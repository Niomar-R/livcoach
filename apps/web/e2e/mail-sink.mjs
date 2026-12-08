// Minimale SMTP-ontvanger voor de rooktest (geen echte mail): de workers leveren hier af en de test leest de
// berichten via HTTP (`GET /messages?to=adres`). Alleen voor lokaal gebruik en CI.
import http from 'node:http';
import net from 'node:net';

const smtpPort = Number(process.env.SINK_SMTP_PORT ?? 1035);
const httpPort = Number(process.env.SINK_HTTP_PORT ?? 1036);
const messages = [];

function decodeQuotedPrintable(text) {
  return text
    .replace(/=\r?\n/gu, '')
    .replace(/=([0-9A-F]{2})/gu, (_, hex) => String.fromCharCode(Number.parseInt(hex, 16)));
}

net
  .createServer((socket) => {
    let buffer = '';
    let inData = false;
    let to = [];
    socket.write('220 sink ESMTP\r\n');
    socket.on('data', (chunk) => {
      buffer += chunk.toString('latin1');
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n');
          if (end === -1) return;
          const raw = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          messages.push({ to, raw: decodeQuotedPrintable(raw) });
          to = [];
          socket.write('250 OK\r\n');
          continue;
        }
        const eol = buffer.indexOf('\r\n');
        if (eol === -1) return;
        const line = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 2);
        const cmd = line.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') socket.write('250-sink\r\n250 8BITMIME\r\n');
        else if (cmd === 'RCPT') {
          to.push((/<([^>]+)>/u.exec(line)?.[1] ?? '').toLowerCase());
          socket.write('250 OK\r\n');
        } else if (cmd === 'DATA') {
          inData = true;
          socket.write('354 go ahead\r\n');
        } else if (cmd === 'QUIT') {
          socket.write('221 bye\r\n');
          socket.end();
        } else socket.write('250 OK\r\n');
      }
    });
    socket.on('error', () => undefined);
  })
  .listen(smtpPort, '127.0.0.1');

http
  .createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const to = (url.searchParams.get('to') ?? '').toLowerCase();
    const found = messages.filter((m) => !to || m.to.includes(to));
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(found));
  })
  .listen(httpPort, '127.0.0.1', () => {
    console.log('[mail-sink] gestart');
  });
