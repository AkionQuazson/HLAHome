// Bouncing balls, from the original Homelight Archive home page.
//
// Balls grow in at a random spot, fly toward random destinations at their
// own speed, and shrink away when they touch another ball. Clicking (or
// tapping) a ball speeds it up and sends it somewhere new.
//
// Any <canvas data-balls> on the page gets a field of them:
//   data-balls="screen"   fills the window (the home page)
//   data-balls            fills the canvas's parent element
//   data-max="20"         most balls at once
//   data-radius="20"      full-size radius in CSS pixels
//   data-every="1000"     ms between new balls
//
// Every click in the field sends out a few soft rings from where it landed,
// in the color of the ball it hit, or a faint ink color on empty space.
(() => {
  const FRAME_MS = 1000 / 60; // the original moved a fixed step per 60 Hz frame
  const MAX_SPEED = 30;
  const RIPPLE_MS = 900; // how long one ring takes to fade out
  const RIPPLE_RINGS = 3; // rings per click
  const RIPPLE_GAP_MS = 140; // delay between rings
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const INTERACTIVE = 'a, button, input, select, textarea, label, summary, [role="button"], [contenteditable=""], [contenteditable="true"]';

  // Bright, varied colors that read on both the cream and the dark background.
  const randomColor = () =>
    `hsl(${Math.floor(Math.random() * 360)} ${65 + Math.floor(Math.random() * 25)}% ${50 + Math.floor(Math.random() * 12)}%)`;

  class Field {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.screen = canvas.dataset.balls === 'screen';
      this.max = Number(canvas.dataset.max) || 20;
      this.radius = Number(canvas.dataset.radius) || 20;
      this.every = Number(canvas.dataset.every) || 1000;
      this.balls = [];
      this.ripples = [];
      this.lastSpawn = -Infinity;
      this.lastFrame = null;

      this.resize();
      new ResizeObserver(() => this.resize()).observe(this.screen ? document.documentElement : canvas.parentElement);

      // Clicks reach the balls through anything drawn over them (headings,
      // text, panels, the site bar), except links, buttons and form fields.
      const area = this.screen ? document : canvas.parentElement;
      area.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        const onControl = e.composedPath().some((el) => el instanceof Element && el.matches(INTERACTIVE));
        if (!onControl) this.poke(e);
      });
      canvas.ballField = this; // handy for poking at it from the console

      if (reducedMotion.matches) this.still();
      else requestAnimationFrame((t) => this.frame(t));
    }

    resize() {
      const box = this.screen
        ? { width: window.innerWidth, height: window.innerHeight }
        : this.canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.width = box.width;
      this.height = box.height;
      this.canvas.width = Math.round(box.width * dpr);
      this.canvas.height = Math.round(box.height * dpr);
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (reducedMotion.matches) this.draw();
    }

    point() {
      return { x: Math.random() * this.width, y: Math.random() * this.height };
    }

    spawn(fullSize = false) {
      this.balls.push({
        position: this.point(),
        destination: this.point(),
        size: fullSize ? this.radius : 0,
        speed: Math.ceil(Math.random() * 10),
        color: randomColor(),
        dying: false,
      });
    }

    poke(e) {
      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height) return;
      let hit = null;
      for (const ball of this.balls) {
        if (ball.dying) continue;
        if (Math.hypot(x - ball.position.x, y - ball.position.y) <= ball.size) {
          ball.speed = Math.min(ball.speed * 1.5, MAX_SPEED);
          ball.destination = this.point();
          hit = ball;
        }
      }
      if (reducedMotion.matches) return;
      this.ripples.push({
        x,
        y,
        start: performance.now(),
        color: hit ? hit.color : getComputedStyle(this.canvas).color,
        strong: Boolean(hit),
      });
    }

    // Rings grow from the click point and fade as they spread.
    drawRipples(now) {
      const { ctx } = this;
      const reach = this.radius * 4;
      const lifetime = RIPPLE_MS + RIPPLE_GAP_MS * (RIPPLE_RINGS - 1);
      this.ripples = this.ripples.filter((r) => now - r.start < lifetime);
      for (const r of this.ripples) {
        for (let i = 0; i < RIPPLE_RINGS; i++) {
          const p = (now - r.start - i * RIPPLE_GAP_MS) / RIPPLE_MS;
          if (p <= 0 || p >= 1) continue;
          const eased = 1 - (1 - p) ** 3; // fast at first, settling outward
          ctx.globalAlpha = (1 - p) ** 2 * (r.strong ? 0.55 : 0.3);
          ctx.strokeStyle = r.color;
          ctx.lineWidth = 2.5 * (1 - p) + 0.5;
          ctx.beginPath();
          ctx.arc(r.x, r.y, 4 + eased * reach, 0, 2 * Math.PI);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = 1;
    }

    step(f) {
      for (const ball of this.balls) {
        if (ball.dying) {
          ball.size -= f;
        } else if (ball.size < this.radius) {
          ball.size = Math.min(this.radius, ball.size + f);
        } else {
          const dx = ball.destination.x - ball.position.x;
          const dy = ball.destination.y - ball.position.y;
          const dist = Math.hypot(dx, dy);
          const stride = ball.speed * f;
          if (dist <= stride) {
            ball.position = ball.destination;
            ball.destination = this.point();
          } else {
            ball.position = {
              x: ball.position.x + (dx / dist) * stride,
              y: ball.position.y + (dy / dist) * stride,
            };
          }
        }
      }

      // Two balls that touch both start to shrink away.
      for (let i = 0; i < this.balls.length; i++) {
        const a = this.balls[i];
        for (let j = i + 1; j < this.balls.length; j++) {
          const b = this.balls[j];
          if (a.dying && b.dying) continue;
          if (Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y) <= a.size + b.size) {
            a.dying = true;
            b.dying = true;
          }
        }
      }

      // At the limit, the oldest ball makes room.
      const alive = this.balls.filter((b) => !b.dying);
      if (alive.length >= this.max) alive[0].dying = true;

      this.balls = this.balls.filter((b) => !(b.dying && b.size <= 0));
    }

    draw(now = performance.now()) {
      const { ctx } = this;
      ctx.clearRect(0, 0, this.width, this.height);
      // Waves pass under the balls, like ripples on water.
      if (this.ripples.length) this.drawRipples(now);
      for (const ball of this.balls) {
        if (ball.size <= 0) continue;
        ctx.fillStyle = ball.color;
        ctx.beginPath();
        ctx.arc(ball.position.x, ball.position.y, ball.size, 0, 2 * Math.PI);
        ctx.fill();
      }
    }

    frame(time) {
      // Time-based steps, so balls move at the same speed on 60 Hz and 144 Hz
      // screens. A long gap (a hidden tab) counts as a single frame.
      const elapsed = this.lastFrame === null ? FRAME_MS : time - this.lastFrame;
      const f = Math.min(elapsed, 100) / FRAME_MS;
      this.lastFrame = time;

      if (time - this.lastSpawn >= this.every) {
        this.spawn();
        this.lastSpawn = time;
      }
      this.step(f);
      this.draw(time);
      requestAnimationFrame((t) => this.frame(t));
    }

    // Reduced motion: a still scatter of balls instead of an animation.
    still() {
      const count = Math.max(3, Math.round(this.max / 2));
      for (let tries = 0; this.balls.length < count && tries < 200; tries++) {
        this.spawn(true);
        const ball = this.balls[this.balls.length - 1];
        const overlaps = this.balls.some(
          (b) => b !== ball && Math.hypot(b.position.x - ball.position.x, b.position.y - ball.position.y) < b.size + ball.size + 8,
        );
        if (overlaps) this.balls.pop();
      }
      this.draw();
    }
  }

  const mount = () => document.querySelectorAll('canvas[data-balls]').forEach((c) => new Field(c));
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();
