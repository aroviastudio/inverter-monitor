import { Buffer } from 'buffer';
import { bytesToHex } from './crc16';

export type WifiProtocolMode = 'at' | 'json' | 'custom';

export interface WifiPayloadResult {
  bytes: Uint8Array;
  previewText: string;
  txHex: string;
}

export const DEFAULT_CUSTOM_TEMPLATE = 'AT+WSMAC={SSID},{PASS}\r\n';

export function buildWifiCommand(
  mode: WifiProtocolMode,
  ssid: string,
  password: string,
  customTemplate: string,
): WifiPayloadResult {
  const cleanSsid = ssid.trim();
  const cleanPass = password;
  let text = '';

  if (mode === 'at') {
    text = `AT+WIFI="${cleanSsid}","${cleanPass}"\r\n`;
  } else if (mode === 'json') {
    text = `${JSON.stringify({ cmd: 'set_wifi', ssid: cleanSsid, password: cleanPass })}\n`;
  } else {
    const template = customTemplate.trim() ? customTemplate : DEFAULT_CUSTOM_TEMPLATE;
    text = template
      .replace(/\\r/g, '\r')
      .replace(/\\n/g, '\n')
      .replace(/\{SSID\}/g, cleanSsid)
      .replace(/\{PASS\}/g, cleanPass);
    if (!text.endsWith('\n') && !text.endsWith('\r')) {
      text += '\r\n';
    }
  }

  const rawBuf = Buffer.from(text, 'utf8');
  const bytes = new Uint8Array(rawBuf);
  const previewText = text
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');

  return {
    bytes,
    previewText,
    txHex: bytesToHex(bytes),
  };
}

export function formatRxBytes(bytes: Uint8Array): { ascii: string; hex: string } {
  let ascii = '';
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 13) ascii += '\\r';
    else if (b === 10) ascii += '\\n';
    else if (b >= 32 && b <= 126) ascii += String.fromCharCode(b);
    else ascii += '.';
  }
  return { ascii, hex: bytesToHex(bytes) };
}
