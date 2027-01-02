import { escapeHtml } from './utils.js';
import { withAvailabilityHint } from './errors/availability-hint.js';

// looked up on each call because this module can load before the DOM
const getStatusDiv = () => document.getElementById('status');
const getFailureLog = () => document.getElementById('failure-log');
const getEnhancedProgressBar = () => document.getElementById('enhanced-progress-bar');

export function logStatus(message, isError = false) {
    if (isError) message = withAvailabilityHint(message);
    const statusDiv = getStatusDiv();
    if (!statusDiv) return;

    statusDiv.dataset.idle = String(!isError && (message === 'Ready' || message === 'Ready.'));
    const safeMessage = escapeHtml(message).replace(/\r?\n/g, '<br>');
    statusDiv.innerHTML = isError ? `${safeMessage}<br><b>_</b>` : safeMessage;

    if (isError) {
        const bar = getEnhancedProgressBar();
        if (bar) bar.style.backgroundColor = '#dc2626';
        window.toast?.error(message);
    }
}

export function logFailure(message, { toast = true } = {}) {
    message = withAvailabilityHint(message);
    const failureLog = getFailureLog();
    if (!failureLog) return;

    failureLog.classList.remove('hidden');
    const p = document.createElement('p');
    p.textContent = message;
    p.style.whiteSpace = 'pre-line';
    failureLog.appendChild(p);
    if (toast) window.toast?.error(message);
}

export function updateProgress(percent, label) {
    const enhancedProgressBar = getEnhancedProgressBar();
    if (!enhancedProgressBar) return;

    enhancedProgressBar.setAttribute('data-determinate', 'true');
    if (percent !== null) {
        enhancedProgressBar.style.width = `${percent}%`;
        enhancedProgressBar.parentElement.setAttribute('aria-valuenow', Math.round(percent));
    }
    if (label) logStatus(label);
}
