// A packet with a one-byte prefix, a big-endian code and a little-endian reading.
function encode(bytes: Uint8Array, little: boolean): void {
  const view = new DataView(bytes.buffer, 1, 6);
  view.setUint16(0, 0x1234);
  view.setFloat32(2, -1.5, little);
}

function decode(bytes: Uint8Array): void {
  const view = new DataView(bytes.buffer, 1);
  console.log(view.byteOffset, view.byteLength, view.getUint16(0), view.getFloat32(2, true));
}

let packet = new Uint8Array(7);
encode(packet, true);
console.log(packet.byteLength, packet[0], packet[1], packet[2]);
decode(packet);
