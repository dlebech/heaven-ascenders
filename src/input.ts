import type { Dir } from '../shared/constants.ts';

export const IS_TOUCH = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
/** Aiming drags shorter than this (share of the full drag) count as a tap: throw at the marker as it stands. */
export const AIM_DEAD = 0.12;

const KEY_DIR: Record<string, Dir> = {
  KeyW: 'U', KeyS: 'D', KeyA: 'L', KeyD: 'R', ArrowUp: 'U', ArrowDown: 'D', ArrowLeft: 'L', ArrowRight: 'R',
};

interface Stick { id: number; ox: number; oy: number; x: number; y: number; el: HTMLElement; knob: HTMLElement; zone: HTMLElement }

/** Unified desktop + touch input. `enabled` gates everything while not in a match. */
export class Input {
  enabled = false;
  mx = 0; mz = 0;            // movement (-1..1), z+ is "down the screen"
  aimX = 0; aimZ = 1;        // touch aim direction (unit); desktop aim is derived from the mouse by main.ts
  fire = false;
  mouseX = innerWidth / 2; mouseY = innerHeight / 2;
  hasMouseAim = !IS_TOUCH;
  dialing = false;           // miracle combo mode
  aiming = false;            // touch: a miracle is dialed; drag on the pad to place it, let go to throw
  throwX = 0; throwZ = 0;    // drag while aiming (length 0..1 = how far to throw)
  onThrow = () => {};
  private aimPtr = -1; private aimOx = 0; private aimOy = 0;
  onDive = () => {};
  onReload = () => {};
  onFlask = () => {};
  onDir = (_d: Dir) => {};
  onDialChange = (_on: boolean) => {};
  onFirstGesture = () => {};
  private keys = new Set<string>();
  private mouseDown = false;
  private L: Stick; private R: Stick;
  private swipe: { id: number; x: number; y: number; done: boolean } | null = null;

  constructor() {
    const $ = (id: string) => document.getElementById(id)!;
    this.L = this.mkStick($('zoneL')); this.R = this.mkStick($('zoneR'));

    // ---------------- desktop
    addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (!this.enabled) return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.keys.add(e.code);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.setDial(true);
      else if (this.dialing && KEY_DIR[e.code]) this.onDir(KEY_DIR[e.code]);
      else if (e.code === 'Space') this.onDive();
      else if (e.code === 'KeyR') this.onReload();
      else if (e.code === 'KeyQ') this.onFlask();
    });
    addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') this.setDial(false);
    });
    addEventListener('blur', () => { this.keys.clear(); this.mouseDown = false; this.setDial(false); });
    // pointermove with a mouse only: a tap on a touch screen also fires a compatibility mousemove,
    // which used to switch a phone over to "mouse aim" at the spot that was tapped
    addEventListener('pointermove', (e) => { if (e.pointerType !== 'mouse') return; this.mouseX = e.clientX; this.mouseY = e.clientY; this.hasMouseAim = true; });
    const canvas = $('c');
    canvas.addEventListener('mousedown', (e) => { if (e.button === 0) this.mouseDown = true; this.onFirstGesture(); });
    addEventListener('mouseup', (e) => { if (e.button === 0) this.mouseDown = false; });
    addEventListener('contextmenu', (e) => e.preventDefault());

    // ---------------- touch
    for (const st of [this.L, this.R]) {
      st.zone.addEventListener('pointerdown', (e) => {
        if (st.id !== -1) return;
        this.onFirstGesture();
        st.id = e.pointerId; st.ox = e.clientX; st.oy = e.clientY; st.x = 0; st.y = 0;
        st.zone.setPointerCapture(e.pointerId);
        const r = st.zone.getBoundingClientRect();
        st.el.style.left = e.clientX - r.left + 'px'; st.el.style.top = e.clientY - r.top + 'px';
        st.el.classList.add('on');
        if (st === this.R) this.hasMouseAim = false;
      });
      st.zone.addEventListener('pointermove', (e) => {
        if (e.pointerId !== st.id) return;
        const max = 52;
        let dx = e.clientX - st.ox, dy = e.clientY - st.oy;
        const d = Math.hypot(dx, dy);
        if (d > max) { // drag the base along so the thumb never "falls off"
          st.ox += (dx / d) * (d - max); st.oy += (dy / d) * (d - max);
          const r = st.zone.getBoundingClientRect();
          st.el.style.left = st.ox - r.left + 'px'; st.el.style.top = st.oy - r.top + 'px';
          dx = (dx / d) * max; dy = (dy / d) * max;
        }
        st.x = dx / max; st.y = dy / max;
        st.knob.style.transform = `translate(${dx}px, ${dy}px)`;
      });
      const end = (e: PointerEvent) => {
        if (e.pointerId !== st.id) return;
        st.id = -1; st.x = 0; st.y = 0;
        st.knob.style.transform = ''; st.el.classList.remove('on'); st.el.style.left = ''; st.el.style.top = '';
      };
      st.zone.addEventListener('pointerup', end); st.zone.addEventListener('pointercancel', end);
    }
    const press = (id: string, fn: () => void) => $(id).addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.onFirstGesture(); fn(); });
    press('btnDive', () => this.onDive());
    press('btnFlask', () => this.onFlask());
    press('btnMiracle', () => this.setDial(!this.dialing));
    const pad = $('swipepad');
    pad.addEventListener('pointerdown', (e) => {
      pad.setPointerCapture(e.pointerId);
      if (this.aiming) { if (this.aimPtr === -1) { this.aimPtr = e.pointerId; this.aimOx = e.clientX; this.aimOy = e.clientY; } return; }
      this.swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, done: false };
    });
    for (const b of pad.querySelectorAll<HTMLElement>('.dp')) {
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.onDir(b.dataset.d as Dir); });
    }
    pad.addEventListener('pointermove', (e) => {
      if (this.aiming) {
        if (e.pointerId !== this.aimPtr) return;
        const max = 110;
        let dx = (e.clientX - this.aimOx) / max, dy = (e.clientY - this.aimOy) / max;
        const d = Math.hypot(dx, dy);
        if (d > 1) { dx /= d; dy /= d; }
        this.throwX = dx; this.throwZ = dy;
        if (d > AIM_DEAD) { this.aimX = dx / Math.min(1, d); this.aimZ = dy / Math.min(1, d); }
        return;
      }
      const s = this.swipe;
      if (!s || s.id !== e.pointerId) return;
      const dx = e.clientX - s.x, dy = e.clientY - s.y;
      if (s.done || Math.hypot(dx, dy) < 30) return;
      // exactly one direction per stroke: lift the finger for the next one
      s.done = true;
      this.onDir(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'R' : 'L') : (dy > 0 ? 'D' : 'U'));
    });
    const sEnd = (e: PointerEvent) => {
      if (this.swipe?.id === e.pointerId) this.swipe = null;
      // only a finger that went down after the combo was finished can throw
      if (this.aiming && e.pointerId === this.aimPtr) { this.aimPtr = -1; if (e.type === 'pointerup') this.onThrow(); }
    };
    pad.addEventListener('pointerup', sEnd); pad.addEventListener('pointercancel', sEnd);

    // viewport lock: no pinch zoom, no double-tap zoom, no rubber-banding
    for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
    document.addEventListener('touchmove', (e) => {
      const t = e.target as HTMLElement;
      if (!t.closest?.('.screen')) e.preventDefault();
    }, { passive: false });
  }

  private mkStick(zone: HTMLElement): Stick {
    const el = zone.querySelector('.stick') as HTMLElement;
    return { id: -1, ox: 0, oy: 0, x: 0, y: 0, el, knob: el.querySelector('i') as HTMLElement, zone };
  }

  /** The combo is complete: the pad turns into an aiming surface until the finger lifts or the dial is cancelled. */
  startAim() {
    this.aiming = true; this.aimPtr = -1; this.throwX = this.throwZ = 0; this.swipe = null;
    document.getElementById('swipepad')!.classList.add('aiming');
  }

  setDial(on: boolean) {
    if (!this.enabled) on = false;
    if (this.dialing === on) return;
    this.dialing = on;
    this.aiming = false; this.aimPtr = -1;
    document.getElementById('swipepad')!.classList.remove('aiming');
    document.getElementById('swipepad')!.classList.toggle('hidden', !on || !IS_TOUCH);
    const mb = document.getElementById('btnMiracle')!;
    mb.classList.toggle('on', on); mb.textContent = on ? 'Cancel' : 'Miracle';
    document.getElementById('touch')!.classList.toggle('dialing', on);
    this.onDialChange(on);
  }

  /** Called once per frame. */
  update() {
    if (!this.enabled) { this.mx = this.mz = 0; this.fire = false; return; }
    let x = 0, z = 0;
    if (!this.dialing) {
      const kd = (c: string) => this.keys.has(c);
      if (kd('KeyW') || kd('ArrowUp')) z -= 1;
      if (kd('KeyS') || kd('ArrowDown')) z += 1;
      if (kd('KeyA') || kd('ArrowLeft')) x -= 1;
      if (kd('KeyD') || kd('ArrowRight')) x += 1;
    }
    const l = Math.hypot(x, z);
    if (l > 0) { x /= l; z /= l; }
    if (this.L.id !== -1) {
      const m = Math.hypot(this.L.x, this.L.y);
      if (m > 0.15) { x = this.L.x; z = this.L.y; }
    }
    this.mx = x; this.mz = z;
    let fire = this.mouseDown && !this.dialing;
    if (this.R.id !== -1) {
      const m = Math.hypot(this.R.x, this.R.y);
      if (m > 0.12) { this.aimX = this.R.x / m; this.aimZ = this.R.y / m; }
      if (m > 0.15) fire = true; // holding the aim stick fires; let go to hold fire
    }
    this.fire = fire;
    this.R.el.classList.toggle('firing', fire && this.R.id !== -1);
  }
}
