import zlib from "node:zlib";

/**
 * Écrit une archive ZIP dans un flux, fichier par fichier (pas de dépendance, peu de mémoire).
 * Format ZIP classique (pas de ZIP64) : suffisant pour un projet, refusé au-delà de 4 Go.
 *
 *   const zip = new ZipWriter(res);
 *   await zip.add("dossier/fichier.txt", buffer, mtimeMs);
 *   await zip.end();
 */
export class ZipWriter {
  #out;
  #offset = 0;
  #entries = [];

  constructor(out) {
    this.#out = out;
  }

  #write(buf) {
    this.#offset += buf.length;
    if (this.#offset > 0xffffffff) throw new Error("Archive trop volumineuse (> 4 Go)");
    const out = this.#out;
    if (out.destroyed) throw new Error("Téléchargement interrompu");
    if (out.write(buf)) return Promise.resolve();
    // Attend que le client lise la suite, ou abandonne s'il a fermé la connexion.
    return new Promise((resolve, reject) => {
      const done = (err) => {
        out.off("drain", onDrain);
        out.off("close", onClose);
        err ? reject(err) : resolve();
      };
      const onDrain = () => done();
      const onClose = () => done(new Error("Téléchargement interrompu"));
      out.once("drain", onDrain);
      out.once("close", onClose);
    });
  }

  async add(name, data, mtime = Date.now()) {
    const nameBuf = Buffer.from(name, "utf8");
    const crc = zlib.crc32(data);
    const deflated = zlib.deflateRawSync(data, { level: 6 });
    // Les fichiers déjà compressés (images…) sont stockés tels quels si la compression n'aide pas.
    const stored = deflated.length >= data.length;
    const body = stored ? data : deflated;
    const { time, date } = dosTime(mtime);
    const entry = { nameBuf, crc, size: data.length, csize: body.length, method: stored ? 0 : 8, time, date, offset: this.#offset };

    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4); // version requise
    header.writeUInt16LE(0x0800, 6); // noms en UTF-8
    header.writeUInt16LE(entry.method, 8);
    header.writeUInt16LE(time, 10);
    header.writeUInt16LE(date, 12);
    header.writeUInt32LE(crc, 14);
    header.writeUInt32LE(entry.csize, 18);
    header.writeUInt32LE(entry.size, 22);
    header.writeUInt16LE(nameBuf.length, 26);
    header.writeUInt16LE(0, 28);
    await this.#write(header);
    await this.#write(nameBuf);
    await this.#write(body);
    this.#entries.push(entry);
  }

  async end() {
    const start = this.#offset;
    for (const e of this.#entries) {
      const h = Buffer.alloc(46);
      h.writeUInt32LE(0x02014b50, 0);
      h.writeUInt16LE(0x031e, 4); // créé par : Unix, v3.0
      h.writeUInt16LE(20, 6);
      h.writeUInt16LE(0x0800, 8);
      h.writeUInt16LE(e.method, 10);
      h.writeUInt16LE(e.time, 12);
      h.writeUInt16LE(e.date, 14);
      h.writeUInt32LE(e.crc, 16);
      h.writeUInt32LE(e.csize, 20);
      h.writeUInt32LE(e.size, 24);
      h.writeUInt16LE(e.nameBuf.length, 28);
      h.writeUInt32LE((0o100644 << 16) >>> 0, 38); // droits rw-r--r--
      h.writeUInt32LE(e.offset, 42);
      await this.#write(h);
      await this.#write(e.nameBuf);
    }
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(this.#entries.length, 8);
    eocd.writeUInt16LE(this.#entries.length, 10);
    eocd.writeUInt32LE(this.#offset - start, 12);
    eocd.writeUInt32LE(start, 16);
    await this.#write(eocd);
    this.#out.end();
  }
}

function dosTime(ms) {
  const d = new Date(Math.max(ms, Date.UTC(1980, 0, 1)));
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}
