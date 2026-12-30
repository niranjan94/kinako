import type { BiStream } from "@number0/iroh";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Node sockets pipe only into Node streams.
import * as NodeStream from "node:stream";

const READ_CHUNK_BYTES = 64 * 1024;

/** One iroh stream as a Node stream. */
export class IrohSocket extends NodeStream.Duplex {
  readonly #stream: BiStream;

  constructor(stream: BiStream) {
    super({ allowHalfOpen: true, readableHighWaterMark: READ_CHUNK_BYTES });
    this.#stream = stream;
  }

  override _read() {
    this.#stream.recv.read(READ_CHUNK_BYTES).then(
      (chunk) => this.push(chunk.length === 0 ? null : chunk),
      (error: Error) => this.destroy(error),
    );
  }

  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error) => void) {
    this.#stream.send.writeAll(chunk).then(() => done(), done);
  }

  override _final(done: (error?: Error) => void) {
    this.#stream.send.finish().then(() => done(), done);
  }

  override _destroy(error: Error | null, done: (error: Error | null) => void) {
    const ignore = () => undefined;
    // Not awaited: stop() never settles while a read is pending (n0-computer/iroh-ffi#309).
    if (!this.writableFinished) this.#stream.send.reset(0n).catch(ignore);
    if (!this.readableEnded) this.#stream.recv.stop(0n).catch(ignore);
    done(error);
  }
}
