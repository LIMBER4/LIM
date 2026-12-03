export type ToastTone = 'neutral' | 'ok' | 'warn' | 'danger';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export class ToastController {
  private readonly el: HTMLElement;
  private timer: number | null = null;

  constructor(el: HTMLElement) {
    this.el = el;
  }

  show(
    message: string,
    tone: ToastTone = 'neutral',
    durationMs = 2600,
    action?: ToastAction
  ): void {
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }

    this.el.innerHTML = '';
    const msgSpan = document.createElement('span');
    msgSpan.className = 'toast-message';
    msgSpan.textContent = message;
    this.el.appendChild(msgSpan);

    if (action) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = action.label;
      btn.addEventListener('click', () => {
        action.onClick();
      });
      this.el.appendChild(btn);
    }

    this.el.dataset['tone'] = tone;
    this.el.dataset['visible'] = 'true';

    this.timer = window.setTimeout(() => {
      this.el.dataset['visible'] = 'false';
      this.timer = null;
    }, durationMs);
  }
}
