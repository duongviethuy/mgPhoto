declare module 'culori' {
  export function converter(mode: string): (color: Record<string, unknown>) => any;
  export function formatHex(color: unknown): string | undefined;
}

declare module '*.svg?raw' {
  const svgRaw: string;
  export default svgRaw;
}

declare module 'libraw-wasm' {
  export default class LibRaw {
    open(buffer: Uint8Array, options?: Record<string, unknown>): Promise<void>;
    imageData(): Promise<{ width: number; height: number; data: Uint8Array }>;
  }
}
