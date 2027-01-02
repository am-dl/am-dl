export class Toaster {
    static _createToast(message, type = 'info', duration = 4000) {
        let container = document.querySelector('.toast-root');
        if (!container) {
            container = document.createElement('div');
            container.className = 'toast-root';
            document.body.appendChild(container);
        }

        const toast = document.createElement('div');
        toast.className = `toast toast--${type}`;
        toast.style.setProperty('--toast-duration', `${duration}ms`);

        const icon = document.createElement('div');
        icon.className = 'toast__icon';

        const content = document.createElement('div');
        content.className = 'toast__content';
        if (message instanceof HTMLElement) {
            content.appendChild(message);
        } else {
            content.textContent = message;
        }

        const closeBtn = document.createElement('button');
        closeBtn.className = 'toast__close';
        closeBtn.textContent = '✕';
        closeBtn.onclick = () => toast.classList.add('toast--hide');

        toast.appendChild(icon);
        toast.appendChild(content);
        toast.appendChild(closeBtn);
        container.appendChild(toast);

        setTimeout(() => {
            if (toast.parentElement) {
                toast.classList.add('toast--hide');
                setTimeout(() => toast.remove(), 200);
            }
        }, duration);
    }

    static info(msg) { this._createToast(msg, 'info'); }
    static success(msg) { this._createToast(msg, 'success'); }
    static error(msg) { this._createToast(msg, 'error'); }
}
