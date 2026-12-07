/* 极简 MQTT 3.1.1 over WebSocket 客户端：只用 QoS0 + retained，无依赖，约 4KB。
   只实现本应用需要的 CONNECT / SUBSCRIBE / PUBLISH / PINGREQ / DISCONNECT。 */
(function (global) {
  "use strict";
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  function str(s) {
    const b = enc.encode(s);
    const out = new Uint8Array(b.length + 2);
    out[0] = (b.length >> 8) & 255;
    out[1] = b.length & 255;
    out.set(b, 2);
    return out;
  }
  function varint(n) {
    const out = [];
    do { let d = n % 128; n = Math.floor(n / 128); if (n) d |= 128; out.push(d); } while (n);
    return out;
  }
  function pack(parts) {
    let len = 0;
    for (const p of parts) len += p.length;
    const out = new Uint8Array(len);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return out;
  }
  function packet(type, body) {
    return pack([new Uint8Array([type, ...varint(body.length)]), body]);
  }

  class MqttLite {
    constructor(opts) {
      this.opts = opts;
      this.urls = opts.urls.slice();
      this.urlIndex = 0;
      this.ws = null;
      this.connected = false;
      this.pid = 1;
      this.topic = opts.topic;
      this.buf = new Uint8Array(0);
      this.pingTimer = null;
      this.deadTimer = null;
      this.closed = false;
      this.retry = 0;
      this.connect();
    }

    connect() {
      const url = this.urls[this.urlIndex % this.urls.length];
      let ws;
      try { ws = new WebSocket(url, ["mqtt"]); } catch (e) { return this.retryLater(); }
      ws.binaryType = "arraybuffer";
      this.ws = ws;

      ws.onopen = () => {
        try {
          ws.send(packet(0x10, pack([str("MQTT"), new Uint8Array([4, 0x02, 0, 60]), str(this.opts.clientId)])));
        } catch (e) {}
      };
      ws.onmessage = (ev) => this.onData(new Uint8Array(ev.data));
      ws.onclose = () => {
        this.connected = false;
        this.stopTimers();
        if (!this.closed) {
          if (this.opts.onClose) this.opts.onClose();
          this.retryLater();
        }
      };
      ws.onerror = () => { try { ws.close(); } catch (e) {} };
    }

    retryLater() {
      this.retry = Math.min(this.retry + 1, 6);
      this.urlIndex++;
      const wait = Math.min(900 * this.retry, 8000) + Math.random() * 600;
      setTimeout(() => { if (!this.closed) this.connect(); }, wait);
    }

    onData(chunk) {
      this.buf = this.buf.length ? pack([this.buf, chunk]) : chunk;
      for (;;) {
        if (this.buf.length < 2) return;
        let mul = 1, len = 0, i = 1, b;
        do {
          if (i >= this.buf.length) return;
          b = this.buf[i++];
          len += (b & 127) * mul;
          mul *= 128;
        } while (b & 128);
        const total = i + len;
        if (this.buf.length < total) return;
        const head = this.buf[0];
        const body = this.buf.slice(i, total);
        this.buf = this.buf.slice(total);
        this.handle(head, body);
      }
    }

    handle(head, body) {
      const t = head >> 4;
      if (t === 2) {
        if (body[1] !== 0) { try { this.ws.close(); } catch (e) {} return; }
        this.connected = true;
        this.retry = 0;
        this.subscribe(this.topic);
        this.startPing();
        if (this.opts.onConnect) this.opts.onConnect();
      } else if (t === 9) {
        if (this.opts.onSuback) this.opts.onSuback();
      } else if (t === 3) {
        const qos = (head >> 1) & 3;
        const tlen = (body[0] << 8) | body[1];
        const topic = dec.decode(body.slice(2, 2 + tlen));
        let off = 2 + tlen;
        if (qos > 0) off += 2;
        if (this.opts.onMessage) this.opts.onMessage(topic, dec.decode(body.slice(off)), !!(head & 1));
      } else if (t === 13) {
        clearTimeout(this.deadTimer);
      }
    }

    publish(topic, msg, retain) {
      if (!this.connected || !this.ws || this.ws.readyState !== 1) return false;
      try {
        this.ws.send(packet(retain ? 0x31 : 0x30, pack([str(topic), enc.encode(msg)])));
        return true;
      } catch (e) { return false; }
    }

    subscribe(topic) {
      const id = this.pid++ & 0xffff;
      try {
        this.ws.send(packet(0x82, pack([new Uint8Array([id >> 8, id & 255]), str(topic), new Uint8Array([0])])));
      } catch (e) {}
    }

    startPing() {
      this.stopTimers();
      this.pingTimer = setInterval(() => {
        if (!this.connected || !this.ws) return;
        try { this.ws.send(packet(0xc0, new Uint8Array(0))); } catch (e) {}
        clearTimeout(this.deadTimer);
        this.deadTimer = setTimeout(() => { try { this.ws.close(); } catch (e) {} }, 12000);
      }, 25000);
    }

    stopTimers() {
      clearInterval(this.pingTimer);
      clearTimeout(this.deadTimer);
    }

    close() {
      this.closed = true;
      this.stopTimers();
      try { this.ws.send(packet(0xe0, new Uint8Array(0))); } catch (e) {}
      try { this.ws.close(); } catch (e) {}
    }
  }

  global.MqttLite = MqttLite;
})(window);
