// Age of War's sound: the original's effects, started by the animation frames that started them in the original,
// and its battle music. All of it plays through the Web Audio API, so many effects can overlap. Never an <audio>
// element: on a phone an element takes over the sound and pauses the player's own music or audiobook.
// The original played its music at full volume and set most effects lower, so both share one main volume
const VOLUME = 0.6;
// Every game on the hub shares one storage, so the keys carry the game's name
const SOUND_KEY = "ageofwar:sound";
const MUSIC_KEY = "ageofwar:music";
const MUSIC = 1035;
// The original's effects, by sound id (web/sounds/<id>.mp3)
const EFFECTS = [
  234, 235, 239, 240, 241, 242, 243, 269, 314, 316, 342, 347, 382, 451, 470, 480, 496, 524, 591, 656, 680, 733, 745,
  843, 972,
];
// A big fight starts the same sound many times in one frame: this many at once is plenty
const MOST_AT_ONCE = 3;
const OVERLAP_MS = 60;

function readSetting(key) {
  try {
    return localStorage.getItem(key) !== "off";
  } catch (e) {
    console.warn("Age of War: couldn't read a sound setting", e);
    return true;
  }
}

function saveSetting(key, on) {
  try {
    localStorage.setItem(key, on ? "on" : "off");
  } catch (e) {
    console.warn("Age of War: couldn't save a sound setting", e);
  }
}

export class Sound {
  constructor() {
    this.ctx = null;
    this.out = null;
    this.on = readSetting(SOUND_KEY);
    this.musicOn = readSetting(MUSIC_KEY);
    this.buffers = new Map();
    this.playing = new Map();
    // The music while it plays or loads: its source (null until it has loaded) and when it began
    this.music = null;
    // How far into the song it stopped, in seconds, so switching the music off and on picks up from there
    this.musicAt = 0;
    // The music plays during a battle, like the original's, and only once the player has touched the page
    this.wantMusic = false;
    // Browsers only allow sound after the player touches the page. A finger's pointerdown doesn't count on phones, its
    // pointerup and touchend do
    const unlock = () => this.unlock();
    for (const press of ["pointerdown", "pointerup", "touchend", "keydown"]) {
      window.addEventListener(press, unlock);
    }
    document.addEventListener("visibilitychange", () => this.update());
    window.addEventListener("pagehide", () => this.close());
  }

  unlock() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.out = this.ctx.createGain();
      this.out.gain.value = VOLUME;
      this.out.connect(this.ctx.destination);
      this.load();
    }
    this.update();
  }

  load() {
    for (const id of EFFECTS) {
      this.decode(id)
        .then((buffer) => this.buffers.set(id, buffer))
        .catch((e) => console.warn(`Age of War: couldn't load sound ${id}`, e));
    }
  }

  async decode(id) {
    const resp = await fetch(`sounds/${id}.mp3`);
    if (!resp.ok) {
      throw new Error(`The sound file answered ${resp.status}`);
    }
    return this.ctx.decodeAudioData(await resp.arrayBuffer());
  }

  // Pauses everything while the page is hidden
  async update() {
    if (!this.ctx || this.ctx.state === "closed") {
      return;
    }
    this.updateMusic();
    try {
      await (document.hidden ? this.ctx.suspend() : this.ctx.resume());
    } catch (e) {
      console.warn("Age of War: couldn't start or pause the sound", e);
    }
  }

  updateMusic() {
    const play = this.wantMusic && this.musicOn && this.ctx !== null && this.ctx.state !== "closed";
    if (play && !this.music) {
      this.startMusic();
    } else if (!play && this.music) {
      this.stopMusic();
    }
  }

  // Music that couldn't load stays silent until the next battle, instead of being asked for again on every update
  async startMusic() {
    const music = { source: null, began: 0 };
    this.music = music;
    try {
      const buffer = await this.decode(MUSIC);
      // The battle may have ended while the music was loading
      if (this.music !== music) {
        return;
      }
      const source = this.ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.connect(this.out);
      source.start(0, this.musicAt);
      music.source = source;
      music.began = this.ctx.currentTime - this.musicAt;
    } catch (e) {
      console.warn("Age of War: couldn't start the music", e);
    }
  }

  // The decoded song takes about 20 MB, so a phone gets that memory back whenever the music stops
  stopMusic() {
    const { source, began } = this.music;
    this.music = null;
    if (source) {
      this.musicAt = (this.ctx.currentTime - began) % source.buffer.duration;
      source.stop();
      source.disconnect();
    }
  }

  setOn(on) {
    this.on = on;
    saveSetting(SOUND_KEY, on);
  }

  setMusicOn(on) {
    this.musicOn = on;
    saveSetting(MUSIC_KEY, on);
    this.updateMusic();
  }

  // The battle started or ended: its music starts from the top each battle
  battle(on) {
    if (on && !this.wantMusic) {
      this.musicAt = 0;
    }
    this.wantMusic = on;
    this.updateMusic();
  }

  // points: the volume the original set on this start, [[seconds, volume], ...] with straight ramps between them,
  // or nothing for full volume
  play(id, points = null) {
    if (!this.on || !this.ctx || this.ctx.state !== "running") {
      return;
    }
    const buffer = this.buffers.get(id);
    if (!buffer) {
      return;
    }
    const now = performance.now();
    const recent = (this.playing.get(id) || []).filter((at) => now - at < OVERLAP_MS);
    if (recent.length >= MOST_AT_ONCE) {
      return;
    }
    recent.push(now);
    this.playing.set(id, recent);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    if (points && points.length) {
      const gain = this.ctx.createGain();
      const start = this.ctx.currentTime;
      gain.gain.setValueAtTime(points[0][1], start);
      for (const [at, volume] of points) {
        gain.gain.linearRampToValueAtTime(volume, start + at);
      }
      source.connect(gain);
      gain.connect(this.out);
    } else {
      source.connect(this.out);
    }
    source.start();
  }

  close() {
    if (this.ctx && this.ctx.state !== "closed") {
      this.ctx.close().catch((e) => console.warn("Age of War: couldn't close the sound", e));
    }
  }
}
