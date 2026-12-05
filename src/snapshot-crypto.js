const marker = new TextEncoder().encode('BACKWARDATION-PAGES-1');
const ivSize = 12;

export async function importSnapshotKey(code) {
  const value = code.trim();
  if (!/^[A-Za-z0-9_-]{43}$/.test(value)) throw new Error('Invalid unlock code format');
  const raw = Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

export async function sealSnapshot(snapshot, key) {
  const iv = crypto.getRandomValues(new Uint8Array(ivSize));
  const data = new TextEncoder().encode(JSON.stringify(snapshot));
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: marker }, key, data));
  const output = new Uint8Array(marker.length + iv.length + sealed.length);
  output.set(marker);
  output.set(iv, marker.length);
  output.set(sealed, marker.length + iv.length);
  return output;
}

export async function openSnapshot(payload, key) {
  const bytes = new Uint8Array(payload);
  const dataOffset = marker.length + ivSize;
  if (bytes.length <= dataOffset + 16 || !marker.every((byte, index) => byte === bytes[index])) {
    throw new Error('Unsupported encrypted data format');
  }
  const iv = bytes.slice(marker.length, dataOffset);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: marker }, key, bytes.slice(dataOffset));
  return JSON.parse(new TextDecoder().decode(plaintext));
}
