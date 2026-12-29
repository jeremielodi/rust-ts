// Native only. Port zero lets the OS choose a free local port.
function exchange(): void {
  using listener = tcpListen("127.0.0.1:0");
  using client = tcpConnect(listener.localAddress());
  using server = listener.accept();
  server.setReadTimeout(2000);
  const packet = new Uint8Array([0, 128, 255]);
  client.writeAll(packet);
  const data = server.readExact(3);
  console.log(data.byteLength, data[0], data[1], data[2]);

  using sender = udpBind("127.0.0.1:0");
  using receiver = udpBind("127.0.0.1:0");
  receiver.setReadTimeout(2000);
  const sent = sender.sendTo(packet, receiver.localAddress());
  const datagram = receiver.receive();
  console.log(sent, datagram[0], datagram[1], datagram[2]);
}

exchange();
