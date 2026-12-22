// Bit streams, zigzag Rice coding and base64url. Everything read here may be hostile.
import { TrackError } from './errors';

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
export const zig = (v: number) => (v >= 0 ? 2 * v : -2 * v - 1);
export const zag = (v: number) => (v & 1 ? -(v + 1) / 2 : v / 2);

export class BitWriter {
  private bits: number[] = [];
  put(v: number, n: number) { for (let i = n - 1; i >= 0; i--) this.bits.push(Math.floor(v / 2 ** i) & 1); }
  /** Rice-coded signed values with the best parameter stored first (4 bits). */
  rice(vals: number[]) {
    const z = vals.map(zig); let best = 0, cost = Infinity;
    for (let k = 0; k < 13; k++) { let c = 0; for (const v of z) c += (v >> k) + 1 + k; if (c < cost) { cost = c; best = k; } }
    this.put(best, 4);
    for (const v of z) { for (let u = v >> best; u > 0; u--) this.bits.push(1); this.bits.push(0); this.put(v & ((1 << best) - 1), best); }
  }
  /** Appends a CRC-8 and returns base64url. */
  finish(): string {
    while (this.bits.length % 8) this.bits.push(0);
    const by: number[] = []; for (let i = 0; i < this.bits.length; i += 8) { let v = 0; for (let k = 0; k < 8; k++) v = v * 2 + this.bits[i + k]; by.push(v); }
    by.push(crc8(by, by.length));
    let s = '';
    for (let i = 0; i < by.length; i += 3) { const a = by[i], b = by[i + 1], c = by[i + 2]; s += ABC[a >> 2] + ABC[((a & 3) << 4) | ((b ?? 0) >> 4)]; if (b !== undefined) s += ABC[((b & 15) << 2) | ((c ?? 0) >> 6)]; if (c !== undefined) s += ABC[c & 63]; }
    return s;
  }
}
export class BitReader {
  private by: Uint8Array; private p = 0; private end: number;
  constructor(code: string, maxChars: number, what = 'track') {
    if (typeof code !== 'string' || code.length < 8 || code.length > maxChars || !/^[A-Za-z0-9_-]+$/.test(code)) throw new TrackError('bad-code', `This ${what} code is damaged.`);
    const n = Math.floor((code.length * 6) / 8); this.by = new Uint8Array(n); let acc = 0, nb = 0, o = 0;
    for (let i = 0; i < code.length; i++) { acc = ((acc << 6) | ABC.indexOf(code[i])) & 0xffffff; nb += 6; if (nb >= 8) { nb -= 8; this.by[o++] = (acc >> nb) & 255; } }
    if (crc8(this.by, n - 1) !== this.by[n - 1]) throw new TrackError('bad-code', `This ${what} code is damaged.`);
    this.end = (n - 1) * 8;
  }
  bit(): number { if (this.p >= this.end) throw new TrackError('bad-code', 'This code is cut short.'); const b = (this.by[this.p >> 3] >> (7 - (this.p & 7))) & 1; this.p++; return b; }
  get(n: number): number { let v = 0; while (n--) v = v * 2 + this.bit(); return v; }
  /** Nothing but zero padding may follow. */
  done() { if (this.end - this.p >= 8) throw new TrackError('bad-code', 'This code is damaged.'); while (this.p < this.end) if (this.bit()) throw new TrackError('bad-code', 'This code is damaged.'); }
  rice(count: number): number[] {
    const k = this.get(4), o: number[] = [];
    for (let i = 0; i < count; i++) { let u = 0; while (this.bit()) if (++u > 4096) throw new TrackError('bad-code', 'This code is damaged.'); o.push(zag(u * 2 ** k + this.get(k))); }
    return o;
  }
}
function crc8(b: ArrayLike<number>, n: number): number { let c = 0x5a; for (let i = 0; i < n; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = c & 128 ? ((c << 1) ^ 0x07) & 255 : (c << 1) & 255; } return c; }
