import Foundation
import AVFoundation
import Speech

let args = CommandLine.arguments

func argValue(_ flag: String) -> String? {
    if let idx = args.firstIndex(of: flag), idx + 1 < args.count {
        return args[idx + 1]
    }
    return nil
}

let outFilePath = argValue("--out")
let stopFilePath = argValue("--stop-file")
let parentPid: pid_t? = argValue("--parent-pid").flatMap { pid_t($0) }

var outHandle: FileHandle? = nil
if let path = outFilePath {
    FileManager.default.createFile(atPath: path, contents: nil)
    outHandle = FileHandle(forWritingAtPath: path)
    outHandle?.seekToEndOfFile()
}

func emit(_ dict: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: dict),
       var line = String(data: data, encoding: .utf8) {
        line.append("\n")
        if let h = outHandle, let bytes = line.data(using: .utf8) {
            h.write(bytes)
            try? h.synchronize()
        } else {
            fputs(line, stdout)
            fflush(stdout)
        }
    }
}

// Parse optional --check-auth or --request-auth flag
func speechStatusString(_ s: SFSpeechRecognizerAuthorizationStatus) -> String {
    switch s {
    case .authorized: return "authorized"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "not_determined"
    @unknown default: return "unknown"
    }
}

func micStatusString(_ s: AVAuthorizationStatus) -> String {
    switch s {
    case .authorized: return "granted"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "not-determined"
    @unknown default: return "unknown"
    }
}

func emitAuthPayload() {
    let speech = speechStatusString(SFSpeechRecognizer.authorizationStatus())
    let mic = micStatusString(AVCaptureDevice.authorizationStatus(for: .audio))
    let combined = (speech == "authorized" && mic == "granted") ? "authorized" : (speech != "authorized" ? speech : "mic_\(mic)")
    emit(["status": combined, "speech": speech, "mic": mic])
}

if args.contains("--check-auth") {
    emitAuthPayload()
    try? outHandle?.close()
    exit(0)
}

if args.contains("--request-auth") {
    let group = DispatchGroup()
    // Request Microphone FIRST so it is always granted BEFORE recording starts
    if AVCaptureDevice.authorizationStatus(for: .audio) == .notDetermined {
        group.enter()
        AVCaptureDevice.requestAccess(for: .audio) { _ in
            group.leave()
        }
    }
    group.enter()
    SFSpeechRecognizer.requestAuthorization { _ in
        group.leave()
    }
    group.notify(queue: .main) {
        emitAuthPayload()
        try? outHandle?.close()
        exit(0)
    }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 45))
    emitAuthPayload()
    try? outHandle?.close()
    exit(0)
}

// Parse optional --hints "word1,word2,..." argument for product vocabulary boosting
var contextualHints: [String] = []
if let rawHints = argValue("--hints") {
    contextualHints = rawHints
        .split(separator: ",")
        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
        .filter { !$0.isEmpty }
}

final class LocalSpeechStreamer {
    private let audioEngine = AVAudioEngine()
    private let recognizer: SFSpeechRecognizer
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private var stopped = false
    private var tapInstalled = false

    init?() {
        guard let rec = SFSpeechRecognizer(locale: Locale(identifier: "en-US")) ?? SFSpeechRecognizer() else {
            return nil
        }
        self.recognizer = rec
    }

    func start() {
        // NEVER trigger an OS permission prompt mid-recording — fail fast if mic or speech isn't pre-authorized.
        let micAuth = AVCaptureDevice.authorizationStatus(for: .audio)
        if micAuth != .authorized {
            emit([
                "event": "error",
                "code": "mic_denied",
                "message": "Microphone permission is not granted for CuePilot Speech Helper. Enable it in Pre-Flight Readiness before recording."
            ])
            exit(2)
        }

        let speechAuth = SFSpeechRecognizer.authorizationStatus()
        switch speechAuth {
        case .authorized:
            DispatchQueue.main.async {
                self.startAudioAndRecognition()
            }
        case .denied:
            emit([
                "event": "error",
                "code": "denied",
                "message": "macOS Speech Recognition permission denied. Enable it in System Settings → Privacy & Security → Speech Recognition."
            ])
            exit(2)
        case .restricted:
            emit([
                "event": "error",
                "code": "restricted",
                "message": "Speech Recognition is restricted on this Mac."
            ])
            exit(2)
        case .notDetermined:
            emit([
                "event": "error",
                "code": "not_determined",
                "message": "Speech Recognition has not been enabled yet. Click Enable Instant in Pre-Flight Readiness before recording."
            ])
            exit(2)
        @unknown default:
            exit(2)
        }
    }

    private func startAudioAndRecognition() {
        guard !stopped else { return }

        if !tapInstalled {
            let inputNode = audioEngine.inputNode
            let recordingFormat = inputNode.outputFormat(forBus: 0)
            guard recordingFormat.sampleRate > 0 && recordingFormat.channelCount > 0 else {
                emit([
                    "event": "error",
                    "code": "no_mic",
                    "message": "No active microphone input format available."
                ])
                exit(3)
            }

            inputNode.installTap(onBus: 0, bufferSize: 1024, format: recordingFormat) { [weak self] buffer, _ in
                self?.request?.append(buffer)
            }
            tapInstalled = true

            audioEngine.prepare()
            do {
                try audioEngine.start()
            } catch {
                emit([
                    "event": "error",
                    "code": "audio_start_failed",
                    "message": "Failed to start audio engine: \(error.localizedDescription)"
                ])
                exit(3)
            }
        }

        beginRecognitionTask()
    }

    private func beginRecognitionTask() {
        guard !stopped else { return }

        task?.cancel()
        task = nil
        request?.endAudio()
        request = nil

        let req = SFSpeechAudioBufferRecognitionRequest()
        req.shouldReportPartialResults = true
        req.taskHint = .dictation
        if #available(macOS 13.0, *) {
            req.addsPunctuation = false
        }
        if #available(macOS 10.15, *), recognizer.supportsOnDeviceRecognition {
            req.requiresOnDeviceRecognition = true
        }
        if !contextualHints.isEmpty {
            req.contextualStrings = contextualHints
        }
        self.request = req

        emit([
            "event": "ready",
            "onDevice": req.requiresOnDeviceRecognition
        ])

        task = recognizer.recognitionTask(with: req) { [weak self] result, error in
            guard let self = self, !self.stopped else { return }

            if let result = result {
                let text = result.bestTranscription.formattedString
                if !text.isEmpty {
                    emit([
                        "event": "transcript",
                        "text": text,
                        "isFinal": result.isFinal
                    ])
                }
                if result.isFinal {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                        self.beginRecognitionTask()
                    }
                    return
                }
            }

            if let error = error {
                let nsErr = error as NSError
                // Ignore benign cancellation or end-of-utterance restarts
                if !self.stopped && nsErr.code != 216 && nsErr.code != 203 && nsErr.code != 1110 {
                    emit([
                        "event": "warning",
                        "message": error.localizedDescription
                    ])
                }
                if !self.stopped {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) {
                        self.beginRecognitionTask()
                    }
                }
            }
        }
    }

    func stop() {
        stopped = true
        task?.cancel()
        task = nil
        request?.endAudio()
        request = nil
        if audioEngine.isRunning {
            audioEngine.stop()
        }
        if tapInstalled {
            audioEngine.inputNode.removeTap(onBus: 0)
            tapInstalled = false
        }
    }
}

guard let streamer = LocalSpeechStreamer() else {
    emit([
        "event": "error",
        "code": "unavailable",
        "message": "SFSpeechRecognizer is unavailable for this locale."
    ])
    exit(1)
}

signal(SIGTERM) { _ in exit(0) }
signal(SIGINT) { _ in exit(0) }

// Exit cleanly if parent process closes stdin (direct spawn mode)
if outFilePath == nil {
    DispatchQueue.global(qos: .background).async {
        while readLine() != nil {}
        DispatchQueue.main.async {
            streamer.stop()
            exit(0)
        }
    }
}

// Exit cleanly when stop-file appears or parent PID exits (LaunchServices .app mode)
if stopFilePath != nil || parentPid != nil {
    Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { _ in
        let shouldStop = stopFilePath.map { FileManager.default.fileExists(atPath: $0) } ?? false
        let parentGone = parentPid.map { kill($0, 0) != 0 } ?? false
        if shouldStop || parentGone {
            streamer.stop()
            try? outHandle?.close()
            exit(0)
        }
    }
}

streamer.start()
RunLoop.main.run()
