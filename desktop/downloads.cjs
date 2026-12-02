const { fetchChapter } = require('./sources.cjs');

class Downloads {
  constructor(library, fetchHtml, delay = 350, loadChapter = item=>fetchChapter(item.url,fetchHtml)) {
    this.library = library;
    this.loadChapter = loadChapter;
    this.delay = delay;
    this.active = new Map();
    this.running = false;
    this.closed = false;
  }

  enqueue(book, ids) {
    const library = this.library;
    const wanted = Array.isArray(ids) ? new Set(ids) : null;
    const candidates = library.all("SELECT id FROM chapters WHERE book_id=? AND body IS NULL AND url<>'' ORDER BY ordinal", book);
    library.transaction(() => {
      for (const { id } of candidates) {
        if (wanted && !wanted.has(id)) continue;
        library.run("INSERT INTO jobs(chapter_id,state,error) VALUES(?,'queued','') ON CONFLICT(chapter_id) DO UPDATE SET state='queued',error='' WHERE jobs.state NOT IN ('queued','running')", id);
      }
    });
    void this.pump();
    return this.list();
  }

  list() {
    return this.library.all("SELECT j.chapter_id,j.state,j.error,c.title,c.book_id,b.title AS book_title FROM jobs j JOIN chapters c ON c.id=j.chapter_id JOIN books b ON b.id=c.book_id ORDER BY CASE j.state WHEN 'running' THEN 0 WHEN 'failed' THEN 1 WHEN 'queued' THEN 2 WHEN 'paused' THEN 3 ELSE 4 END, b.title,c.ordinal");
  }

  change(action, book) {
    const constraints = book ? ' AND chapter_id IN (SELECT id FROM chapters WHERE book_id=?)' : '';
    const args = book ? [book] : [];
    const commands = {
      pause: "UPDATE jobs SET state='paused' WHERE state='queued'",
      resume: "UPDATE jobs SET state='queued' WHERE state='paused'",
      retry: "UPDATE jobs SET state='queued',error='' WHERE state='failed'",
      clear: "DELETE FROM jobs WHERE state='done'"
    };
    if (!Object.hasOwn(commands, action)) throw new Error('未知下载操作。');
    this.library.run(commands[action] + constraints, ...args);
    void this.pump();
    return this.list();
  }

  async open(id) {
    const item = this.library.get('SELECT id,url,body,book_id FROM chapters WHERE id=?', id);
    if (!item) throw new Error('这个章节已不存在。');
    if (!item.body && item.url) await this.download(item);
    return this.library.chapter(id);
  }

  download(item) {
    if (this.active.has(item.id)) return this.active.get(item.id);
    const work = (async () => {
      const lib = this.library;
      lib.run("INSERT INTO jobs VALUES(?,'running','') ON CONFLICT(chapter_id) DO UPDATE SET state='running',error=''", item.id);
      try {
        const chapter = await this.loadChapter(item);
        if (this.closed) return;
        lib.transaction(() => {
          lib.setBody(item.id, chapter.paragraphs,chapter);
          lib.run("UPDATE jobs SET state='done',error='' WHERE chapter_id=?", item.id);
        });
      } catch (error) {
        if (this.closed) return;
        const message = error.name === 'TimeoutError' ? '连接超时，请稍后重试。' :
          error.message === 'fetch failed' ? '连接书源失败，请检查网络后重试。' : error.message;
        lib.transaction(() => {
          lib.run("UPDATE chapters SET state='failed',error=? WHERE id=? AND body IS NULL", message, item.id);
          lib.run("UPDATE jobs SET state='failed',error=? WHERE chapter_id=?", message, item.id);
        });
        throw new Error(message);
      }
    })();
    this.active.set(item.id, work);
    work.then(() => this.active.delete(item.id), () => this.active.delete(item.id));
    return work;
  }

  async pump() {
    if (this.running || this.closed) return;
    this.running = true;
    try {
      while (!this.closed) {
        const item = this.library.get("SELECT c.id,c.url,c.book_id FROM jobs j JOIN chapters c ON c.id=j.chapter_id WHERE j.state='queued' ORDER BY c.book_id,c.ordinal LIMIT 1");
        if (!item) return;
        await this.download(item).catch(() => {});
        if (this.delay) await new Promise(resolve => setTimeout(resolve, this.delay));
      }
    } finally {
      this.running = false;
    }
  }

  close() { this.closed = true; }
}

module.exports = { Downloads };
