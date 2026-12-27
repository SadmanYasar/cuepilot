import Foundation
import AVFoundation
import Speech

func emit(_ dict: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: dict),
       let line = String(data: data, encoding: .utf8) {
        print(line)
        fflush(stdout)
    }
}

// Parse optional --check-auth or --request-auth flag
let args = CommandLine.arguments
func statusString(_ s: SFSpeechRecognizerAuthorizationStatus) -> String {
    switch s {
    case .authorized: return "authorized"
    case .denied: return "denied"
    case .restricted: return "restricted"
    case .notDetermined: return "not_determined"
    @unknown default: return "unknown"
    }
}

if args.contains("--check-auth") {
    emit(["status": statusString(SFSpeechRecognizer.authorizationStatus())])
    exit(0)
}

if args.contains("--request-auth") {
    SFSpeechRecognizer.requestAuthorization { authStatus in
        emit(["status": statusString(authStatus)])
        exit(0)
    }
    RunLoop.main.run(until: Date(timeIntervalSinceNow: 30))
    emit(["status": statusString(SFSpeechRecognizer.authorizationStatus())])
    exit(0)
}

// Parse optional --hints "word1,word2,..." argument for product vocabulary boosting
var contextualHints: [String] = []
if let idx = args.firstIndex(of: "--hints"), idx + 1 < args.count {
    contextualHints = args[idx + 1]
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
        SFSpeechRecognizer.requestAuthorization { [weak self] authStatus in
            guard let self = self else { return }
            switch authStatus {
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
                    "message": "Speech Recognition authorization was not granted."
                ])
                exit(2)
            @unknown default:
                exit(2)
            }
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

// Exit cleanly if parent process closes stdin
DispatchQueue.global(qos: .background).async {
    while readLine() != nil {}
    DispatchQueue.main.async {
        streamer.stop()
        exit(0)
    }
}

streamer.start()
RunLoop.main.run()
