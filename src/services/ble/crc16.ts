export function calculateCRC16(bytes: Uint8Array): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x0001) !== 0) {
        crc >>= 1;
        crc ^= 0xa001;
      } else {
        crc >>= 1;
      }
    }
  }
  return crc & 0xffff;
}

export function appendCRC16(frame: number[]): Uint8Array {
  const data = new Uint8Array(frame);
  const crc = calculateCRC16(data);
  const out = new Uint8Array(frame.length + 2);
  out.set(data, 0);
  out[frame.length] = crc & 0xff; // Low byte
  out[frame.length + 1] = (crc >> 8) & 0xff; // High byte
  return out;
}

export function verifyCRC16(packet: Uint8Array): boolean {
  if (packet.length < 4) return false;
  const payload = packet.subarray(0, packet.length - 2);
  const received = packet[packet.length - 2] | (packet[packet.length - 1] << 8);
  return calculateCRC16(payload) === received;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}
