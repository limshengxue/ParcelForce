const unavailable = "Live microphone filtering is unavailable in this browser. Microphone stopped; use dictation or text instead.";

/** Owns processed media only; the caller retains ownership of the raw stream. */
export class MicrophoneGate {
  private context?: AudioContext;
  private source?: MediaStreamAudioSourceNode;
  private destination?: MediaStreamAudioDestinationNode;
  private node?: AudioWorkletNode;
  private closed = false;
  private revision = 0;
  private ready = false;

  constructor(private raw: MediaStream, private threshold: number, private muted: boolean,
    private onFailure: (message: string) => void) {}

  async start(): Promise<MediaStream | undefined> {
    if (this.closed) return;
    if (typeof AudioContext !== "function" || typeof AudioWorkletNode !== "function") throw new Error(unavailable);
    const context = this.context = new AudioContext();
    context.onstatechange = () => {
      if (!this.closed && this.ready && context.state !== "running") this.onFailure("Live microphone filtering stopped. Reconnect explicitly or continue by text.");
    };
    if (!context.audioWorklet) throw new Error(unavailable);
    this.destination = context.createMediaStreamDestination();
    this.destination.stream.getAudioTracks().forEach(track => { track.enabled = false; });
    // Either await can finish after End. Never create/connect nodes in that case.
    await context.resume();
    if (this.closed) return;
    await context.audioWorklet.addModule(new URL("./microphone-processor.js", import.meta.url));
    if (this.closed) return;
    const node = this.node = new AudioWorkletNode(context, "live-microphone-gate", {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      channelCount: 1, channelCountMode: "explicit", channelInterpretation: "speakers",
      processorOptions: { threshold: this.threshold, muted: this.muted },
    });
    node.port.onmessage = (event: MessageEvent<{ revision: number }>) => {
      if (!this.closed && event.data.revision === this.revision) this.enableOutput(!this.muted);
    };
    node.onprocessorerror = () => {
      if (!this.closed) this.onFailure("Live microphone filtering failed. Microphone stopped; reconnect or continue by text.");
    };
    this.source = context.createMediaStreamSource(this.raw);
    this.source.connect(node);
    node.connect(this.destination);
    this.ready = true;
    this.enableOutput(!this.muted);
    return this.destination.stream;
  }

  private enableOutput(enabled: boolean): void {
    this.destination?.stream.getAudioTracks().forEach(track => { track.enabled = enabled; });
  }

  /** Disable transport until the render thread acknowledges flushing stale samples. */
  private configure(): void {
    if (this.closed) return;
    this.enableOutput(false);
    this.node?.port.postMessage({ threshold: this.threshold, muted: this.muted, revision: ++this.revision });
  }
  setThreshold(threshold: number): boolean {
    if (threshold === this.threshold) return false;
    this.threshold = threshold;
    this.configure();
    return true;
  }
  setMuted(muted: boolean): void {
    this.muted = muted;
    this.configure();
  }
  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.enableOutput(false);
    this.source?.disconnect();
    this.node?.disconnect();
    if (this.node) { this.node.port.onmessage = null; this.node.port.close(); }
    this.destination?.disconnect();
    this.destination?.stream.getTracks().forEach(track => track.stop());
    const context = this.context;
    if (context) context.onstatechange = null;
    if (context) void context.close().catch(() => { /* Capture is already disconnected and all processed tracks stopped. */ });
  }
}
