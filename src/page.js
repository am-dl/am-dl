import { searchDropdown } from './search.js';

const mainContainer = document.getElementById('mainContainer');
const downloadPage = document.getElementById('download-page');
const settingsPage = document.getElementById('settings-page');
const infoPage = document.getElementById('info-page');

let containerHeightRafId = null;
let pageResizeObserver = null;

export function setContainerHeight(pageElement) {
    if (window.innerWidth <= 640) return;
    if (pageElement) {
        let oldDisplay = '';
        if (typeof searchDropdown !== 'undefined' && searchDropdown) {
            oldDisplay = searchDropdown.style.display;
            searchDropdown.style.display = 'none';
        }

        mainContainer.style.height = `${pageElement.scrollHeight}px`;

        if (typeof searchDropdown !== 'undefined' && searchDropdown) {
            searchDropdown.style.display = oldDisplay;
        }
    }
}

function getActivePageElement() {
    if (mainContainer.classList.contains('settings-active')) return settingsPage;
    if (mainContainer.classList.contains('info-active')) return infoPage;
    return downloadPage;
}

export function updateHeight(pageElement = null) {
    if (window.innerWidth <= 640) {
        mainContainer.style.removeProperty('height');
        return;
    }
    const target = pageElement || getActivePageElement();
    if (!target) return;
    if (containerHeightRafId !== null) {
        cancelAnimationFrame(containerHeightRafId);
    }
    containerHeightRafId = requestAnimationFrame(() => {
        containerHeightRafId = null;
        setContainerHeight(target);
    });
}

export function initPageResizeObserver() {
    if (pageResizeObserver) {
        pageResizeObserver.disconnect();
        pageResizeObserver = null;
    }
    if (window.innerWidth <= 640 || typeof ResizeObserver === 'undefined') return;

    pageResizeObserver = new ResizeObserver(() => {
        updateHeight();
    });

    [downloadPage, settingsPage, infoPage].forEach((page) => {
        if (page) pageResizeObserver.observe(page);
    });
}

// without inert, Tab reached buttons on a closed page and the browser scrolled
// the whole site sideways to show them
function usePage(activePage, focusId) {
    for (const page of [downloadPage, settingsPage, infoPage]) page.inert = page !== activePage;
    document.getElementById(focusId).focus({ preventScroll: true });
}

export function toggleSettings(show) {
    mainContainer.classList.toggle('settings-active', show);
    const targetPage = show ? settingsPage : downloadPage;
    usePage(targetPage, show ? 'back-button' : 'settings-toggle');
    targetPage.addEventListener('transitionend', () => setContainerHeight(targetPage), { once: true });
    updateHeight(targetPage);
    if (!show) setContainerHeight(downloadPage);
}

export function toggleInfo(show) {
    mainContainer.classList.toggle('info-active', show);
    const targetPage = show ? infoPage : downloadPage;
    usePage(targetPage, show ? 'info-back-button' : 'info-toggle');
    targetPage.addEventListener('transitionend', () => setContainerHeight(targetPage), { once: true });
    updateHeight(targetPage);
    if (!show) setContainerHeight(downloadPage);
}
