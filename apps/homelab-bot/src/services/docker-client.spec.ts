import { describe, expect, it } from 'vitest';
import { demuxDockerLogStream } from './docker-client.js';

function makeDockerFrame(streamType: 1 | 2, text: string): Uint8Array {
  const payload = new TextEncoder().encode(text);
  const frame = new Uint8Array(8 + payload.length);
  frame[0] = streamType;
  const view = new DataView(frame.buffer);
  view.setUint32(4, payload.length, false);
  frame.set(payload, 8);
  return frame;
}

describe('docker-client', () => {
  it('decodifica frames binários multiplexados stdout/stderr e remove códigos ANSI', () => {
    const f1 = makeDockerFrame(1, '\u001b[32mINFO\u001b[0m server ready\n');
    const f2 = makeDockerFrame(2, 'WARN cache miss\n');
    const combined = new Uint8Array(f1.length + f2.length);
    combined.set(f1, 0);
    combined.set(f2, f1.length);

    const result = demuxDockerLogStream(combined);
    expect(result).toBe('INFO server ready\nWARN cache miss\n');
  });

  it('faz fallback limpo para texto UTF-8 direto quando o container usa TTY', () => {
    const plain = new TextEncoder().encode('\u001b[31mERROR\u001b[0m plain tty line\n');
    expect(demuxDockerLogStream(plain)).toBe('ERROR plain tty line\n');
    expect(demuxDockerLogStream(new Uint8Array())).toBe('');
  });
});
