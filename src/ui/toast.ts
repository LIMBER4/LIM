export type ToastTone = 'neutral' | 'ok' | 'warn' | 'danger';

export class ToastController {
  private readonly el: HTMLElement;
  private timer: number | null = null;

  constructor(el: HTMLElement) {
    this.el = el;
  }

  show(message: string, tone: ToastTone = 'neutral', durationMs = 2600): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    this.el.textContent = message;
    this.el.dataset['tone'] = tone;
    this.el.dataset['visible'] = 'true';

    this.timer = window.setTimeout(() => {
      this.el.dataset['visible'] = 'false';
      this.timer = null;
    }, durationMs);
  }
}
