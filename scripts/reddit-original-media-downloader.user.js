// ==UserScript==
// @name         Reddit Original Media Downloader
// @namespace    http://tampermonkey.net/
// @version      1.0.1
// @description  Redirects preview.redd.it to full-res i.redd.it and downloads original Reddit images, GIFs, and videos via hover button or right-click menu.
// @author       MrChuw
// @match        *://*.reddit.com/*
// @match        *://preview.redd.it/*
// @downloadURL  https://github.com/MrChuw/UserScripts/raw/main/scripts/reddit-original-media-downloader.user.js
// @updateURL    https://github.com/MrChuw/UserScripts/raw/main/scripts/reddit-original-media-downloader.user.js
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      reddit.com
// @connect      www.reddit.com
// @connect      i.redd.it
// @connect      v.redd.it
// @connect      preview.redd.it
// @connect      external-preview.redd.it
// @connect      giphy.com
// @connect      *.giphy.com
// ==/UserScript==

(function() {
    'use strict';

    // --- Configuration ---
    const ENABLE_LOG = false;
    const USE_HOVER_BUTTON = true; // true = floating hover icon button | false = Tampermonkey right-click context menu

    function log(...args) {
        if (ENABLE_LOG) {
            console.log('[Reddit Media Downloader]', ...args);
        }
    }

    // Helper: Unwrap /media?url=... links if present
    function unwrapRedditMediaLink(href) {
        if (!href) return null;
        try {
            const url = new URL(href, window.location.origin);
            if (url.pathname === '/media' && url.searchParams.has('url')) {
                return url.searchParams.get('url');
            }
            return url.href;
        } catch (e) {
            return null;
        }
    }

    // Helper: Find a wrapping <a> tag pointing to an original .gif (for comment/post GIFs)
    function findWrappingGifLink(el) {
        let curr = el;
        while (curr) {
            if (curr.tagName === 'A' && curr.href) {
                const unwrapped = unwrapRedditMediaLink(curr.href);
                if (unwrapped) {
                    try {
                        const u = new URL(unwrapped);
                        if (
                            u.pathname.toLowerCase().endsWith('.gif') &&
                            u.searchParams.get('format') !== 'mp4'
                        ) {
                            return toOriginalUrl(unwrapped) || unwrapped;
                        }
                    } catch (e) {}
                }
            }
            curr = curr.parentElement || (curr.getRootNode() && curr.getRootNode().host);
        }
        return null;
    }

    // Helper: Convert preview.redd.it / external-preview.redd.it URLs to original URLs
    function toOriginalUrl(urlStr) {
        if (!urlStr) return null;
        try {
            const url = new URL(urlStr);

            if (url.hostname === 'i.redd.it') {
                return url.origin + url.pathname;
            }

            if (url.hostname === 'external-preview.redd.it') {
                return url.href;
            }

            if (url.hostname === 'preview.redd.it') {
                if (url.pathname.includes('giphy.gif') || url.searchParams.get('format') === 'mp4') {
                    return url.href;
                }
                const filename = url.pathname.split('/').pop();
                const match = filename.match(/([a-zA-Z0-9]+)\.(jpg|jpeg|png|gif|webp|mp4)$/i);
                if (match) {
                    return `https://i.redd.it/${match[1]}.${match[2]}`;
                }
                return url.href;
            }

            if (url.hostname === 'giphy.com' || url.hostname.endsWith('.giphy.com')) {
                return url.origin + url.pathname;
            }
        } catch (e) {
            log('Error parsing URL in toOriginalUrl:', urlStr, e);
        }
        return null;
    }

    // 1. Auto-redirect if you open a preview.redd.it image/gif directly in a tab
    if (window.location.hostname === 'preview.redd.it') {
        const orig = toOriginalUrl(window.location.href);
        if (orig && orig !== window.location.href) {
            window.location.replace(orig);
        }
        return;
    }

    // Helper: Trigger download
    function downloadUrl(url, customName = null, onDone = null) {
        let filename = customName;
        if (!filename) {
            try {
                const u = new URL(url);
                filename = u.pathname.split('/').pop() || 'reddit_media';
                const formatParam = u.searchParams.get('format');

                if (formatParam === 'mp4' && filename.toLowerCase().endsWith('.gif')) {
                    filename = filename.replace(/\.gif$/i, '.mp4');
                } else if (!filename.includes('.') && formatParam) {
                    filename += `.${formatParam}`;
                }
            } catch (e) {
                filename = 'reddit_media';
            }
        }

        log('Triggering download:', { url, filename });

        if (typeof GM_download === 'function') {
            GM_download({
                url: url,
                name: filename,
                onload: () => {
                    log('Download completed:', filename);
                    if (onDone) onDone(true);
                },
                onerror: (err) => {
                    log('GM_download failed, opening in new tab:', err);
                    window.open(url, '_blank');
                    if (onDone) onDone(false);
                }
            });
        } else {
            window.open(url, '_blank');
            if (onDone) onDone(true);
        }
    }

    // Helper: Walk up DOM + Shadow DOM hosts
    function getHostPlayer(el) {
        let curr = el;
        while (curr) {
            if (curr.tagName === 'SHREDDIT-PLAYER' || curr.tagName === 'SHREDDIT-PLAYER-2') {
                return curr;
            }
            curr = curr.parentElement || (curr.getRootNode() && curr.getRootNode().host);
        }
        return null;
    }

    // Helper: Check if an element is inside a comment (piercing Shadow DOM)
    function isInsideComment(el) {
        let current = el;
        while (current) {
            if (
                current.tagName === 'SHREDDIT-COMMENT' ||
                (current.classList && (current.classList.contains('comment') || current.classList.contains('Comment'))) ||
                (current.getAttribute && current.getAttribute('data-testid') === 'comment')
            ) {
                return true;
            }
            current = current.parentElement || (current.getRootNode() && current.getRootNode().host);
        }
        return false;
    }

    // Helper: Fetch highest quality v.redd.it MP4 from post JSON
    function fetchAndDownloadRedditVideo(postUrl, fallbackVideoUrl = null, onDone = null) {
        if (!postUrl) {
            if (fallbackVideoUrl) downloadUrl(fallbackVideoUrl, null, onDone);
            else {
                alert('Could not locate post URL to resolve video stream.');
                if (onDone) onDone(false);
            }
            return;
        }

        const cleanPostUrl = postUrl.split('?')[0].replace(/\/$/, '') + '.json';
        log('Fetching post JSON for video:', cleanPostUrl);

        GM_xmlhttpRequest({
            method: 'GET',
            url: cleanPostUrl,
            onload: function(response) {
                try {
                    const data = JSON.parse(response.responseText);
                    const postData = data[0]?.data?.children[0]?.data;

                    const mediaObj = postData?.secure_media?.reddit_video
                                  || postData?.media?.reddit_video
                                  || postData?.crosspost_parent_list?.[0]?.secure_media?.reddit_video;

                    if (mediaObj && mediaObj.fallback_url) {
                        const cleanMp4 = mediaObj.fallback_url.split('?')[0];
                        const videoId = cleanMp4.split('/')[3] || 'reddit_video';
                        log('Extracted v.redd.it fallback_url:', cleanMp4);
                        downloadUrl(cleanMp4, `${videoId}.mp4`, onDone);
                        return;
                    }
                } catch (err) {
                    log('Error parsing Reddit video JSON:', err);
                }

                if (fallbackVideoUrl) {
                    downloadUrl(fallbackVideoUrl, null, onDone);
                } else {
                    alert('Could not extract high-res MP4 stream for this video.');
                    if (onDone) onDone(false);
                }
            },
            onerror: function(err) {
                log('GM_xmlhttpRequest failed:', err);
                if (fallbackVideoUrl) downloadUrl(fallbackVideoUrl, null, onDone);
                else {
                    alert('Failed to fetch Reddit post metadata.');
                    if (onDone) onDone(false);
                }
            }
        });
    }

    // Helper: Find closest Reddit post permalink (only if NOT inside a comment)
    function findPostPermalink(el) {
        if (isInsideComment(el)) return null;

        let current = el;
        while (current) {
            if (current.tagName === 'SHREDDIT-POST') {
                const permalink = current.getAttribute('permalink');
                if (permalink) return new URL(permalink, window.location.origin).href;
            }
            if (current.dataset && current.dataset.permalink) {
                return new URL(current.dataset.permalink, window.location.origin).href;
            }
            if (current.querySelector) {
                const commentsLink = current.querySelector('a[href*="/comments/"]');
                if (commentsLink) return commentsLink.href;
            }
            current = current.parentElement || (current.getRootNode() && current.getRootNode().host);
        }

        if (window.location.pathname.includes('/comments/')) {
            return window.location.href;
        }
        return null;
    }

    // Helper: Extract media info from a DOM element (IMG, VIDEO, or SHREDDIT-PLAYER)
    function extractMediaFromElement(el) {
        if (!el || !el.getBoundingClientRect) return null;

        const hostPlayer = getHostPlayer(el);
        const anchorEl = hostPlayer || el;

        const rect = anchorEl.getBoundingClientRect();
        if (rect.width < 80 || rect.height < 80) return null;

        // 0. If wrapped in an <a> pointing to an original .gif (e.g. comment GIFs), prefer that real .gif URL
        const wrappingGifUrl = findWrappingGifLink(anchorEl);
        if (wrappingGifUrl) {
            return { type: 'direct', url: wrappingGifUrl, targetEl: anchorEl };
        }

        // 1. Standard Image / GIF
        if (el.tagName === 'IMG' && el.src) {
            const orig = toOriginalUrl(el.src);
            if (orig) return { type: 'direct', url: orig, targetEl: anchorEl };
        }

        // 2. HTML5 Video (Comment GIFs, Reddit GIF-MP4s, or v.redd.it Videos)
        if (el.tagName === 'VIDEO') {
            const sources = [
                el.currentSrc,
                el.src,
                ...Array.from(el.querySelectorAll('source')).map(s => s.src)
            ].filter(Boolean);

            for (const src of sources) {
                const directUrl = toOriginalUrl(src);
                if (directUrl) {
                    return { type: 'direct', url: directUrl, targetEl: anchorEl };
                }

                if (src.includes('v.redd.it') && src.includes('.mp4')) {
                    return { type: 'reddit_video', url: src.split('?')[0], postUrl: findPostPermalink(anchorEl), targetEl: anchorEl };
                }
            }

            if (sources.some(s => s.startsWith('blob:')) || hostPlayer) {
                const postUrl = findPostPermalink(anchorEl);
                if (postUrl) {
                    return { type: 'reddit_video', url: null, postUrl, targetEl: anchorEl };
                }
            }
        }

        // 3. Modern Reddit Video Player Custom Element (Shadow DOM)
        if (el.tagName === 'SHREDDIT-PLAYER' || el.tagName === 'SHREDDIT-PLAYER-2') {
            if (el.shadowRoot) {
                const innerVideo = el.shadowRoot.querySelector('video');
                if (innerVideo) {
                    const innerMedia = extractMediaFromElement(innerVideo);
                    if (innerMedia) return { ...innerMedia, targetEl: el };
                }
            }

            const src = el.getAttribute('src');
            if (src) {
                const directUrl = toOriginalUrl(src);
                if (directUrl) return { type: 'direct', url: directUrl, targetEl: el };
            }

            const postUrl = findPostPermalink(el);
            if (postUrl) {
                return {
                    type: 'reddit_video',
                    url: src && src.includes('.mp4') ? src.split('?')[0] : null,
                    postUrl,
                    targetEl: el
                };
            }
        }

        return null;
    }

    // Helper: Execute download for a resolved media object
    function triggerMediaDownload(media, onDone = null) {
        if (!media) {
            if (onDone) onDone(false);
            return;
        }
        if (media.type === 'direct') {
            downloadUrl(media.url, null, onDone);
        } else if (media.type === 'reddit_video') {
            fetchAndDownloadRedditVideo(media.postUrl, media.url, onDone);
        }
    }

    function isPointInsideElement(x, y, el, padding = 16) {
        if (!el || !document.contains(el)) return false;
        const rect = el.getBoundingClientRect();
        return (
            rect.width > 0 &&
            rect.height > 0 &&
            x >= rect.left - padding &&
            x <= rect.right + padding &&
            y >= rect.top - padding &&
            y <= rect.bottom + padding
        );
    }

    // Helper: Find media at cursor coordinates (piercing Shadow DOM & walking ancestors)
    function findMediaAtCursor(x, y, composedPath = []) {
        // 1. Check composedPath
        for (const el of composedPath) {
            const media = extractMediaFromElement(el);
            if (media) return media;
        }

        // 2. Check elementsFromPoint & walk up their ancestors/shadow hosts
        const elementsAtPoint = document.elementsFromPoint(x, y);
        for (const el of elementsAtPoint) {
            let curr = el;
            while (curr) {
                const media = extractMediaFromElement(curr);
                if (media) return media;
                curr = curr.parentElement || (curr.getRootNode() && curr.getRootNode().host);
            }

            if (el.shadowRoot) {
                const shadowEls = el.shadowRoot.elementsFromPoint(x, y);
                for (const sEl of shadowEls) {
                    const sMedia = extractMediaFromElement(sEl);
                    if (sMedia) return sMedia;
                }
            }
        }

        // 3. Spatial fallback: check any visible video/player whose bounding box contains the cursor
        const players = document.querySelectorAll('shreddit-player, shreddit-player-2, video');
        for (const player of players) {
            if (isPointInsideElement(x, y, player, 0)) {
                const media = extractMediaFromElement(player);
                if (media) return media;
            }
        }

        return null;
    }

    // =========================================================================
    // MODE A: Tampermonkey Right-Click Context Menu (USE_HOVER_BUTTON === false)
    // =========================================================================
    if (!USE_HOVER_BUTTON) {
        let lastContextMedia = null;

        window.addEventListener('contextmenu', (e) => {
            const path = e.composedPath ? e.composedPath() : [];
            lastContextMedia = findMediaAtCursor(e.clientX, e.clientY, path);
            log('Context menu opened over media:', lastContextMedia);
        }, { capture: true });

        if (typeof GM_registerMenuCommand === 'function') {
            GM_registerMenuCommand('Download Original Reddit Media', () => {
                if (!lastContextMedia) {
                    alert('No downloadable Reddit image, GIF, or video detected under the right-click position.');
                    return;
                }
                triggerMediaDownload(lastContextMedia);
            });
        } else {
            log('GM_registerMenuCommand is not available in this userscript manager.');
        }

        log('Right-click context menu downloader initialized on:', window.location.href);
        return;
    }

    // =========================================================================
    // MODE B: Floating Hover Download Button (USE_HOVER_BUTTON === true)
    // =========================================================================
    const ICON_DOWNLOAD = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`;
    const ICON_LOADING  = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" style="animation: rmd-spin 1s linear infinite;"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;
    const ICON_CHECK    = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4ade80" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;

    const styleEl = document.createElement('style');
    styleEl.textContent = `
        @keyframes rmd-spin {
            from { transform: rotate(0deg); }
            to { transform: rotate(360deg); }
        }
    `;
    document.head.appendChild(styleEl);

    const downloadBtn = document.createElement('button');
    downloadBtn.type = 'button';
    downloadBtn.title = 'Download Original Media';
    downloadBtn.innerHTML = ICON_DOWNLOAD;
    Object.assign(downloadBtn.style, {
        position: 'fixed',
        zIndex: '2147483647',
        display: 'none',
        alignItems: 'center',
        justifyContent: 'center',
        width: '32px',
        height: '32px',
        padding: '0',
        border: '1px solid rgba(255, 255, 255, 0.22)',
        borderRadius: '8px',
        backgroundColor: 'rgba(18, 18, 18, 0.78)',
        backdropFilter: 'blur(6px)',
        color: '#ffffff',
        cursor: 'pointer',
        boxShadow: '0 2px 8px rgba(0, 0, 0, 0.35)',
        transition: 'background-color 0.15s ease, transform 0.1s ease, opacity 0.15s ease'
    });

    downloadBtn.addEventListener('mouseenter', () => {
        downloadBtn.style.backgroundColor = 'rgba(0, 0, 0, 0.92)';
        downloadBtn.style.transform = 'scale(1.06)';
    });
    downloadBtn.addEventListener('mouseleave', () => {
        downloadBtn.style.backgroundColor = 'rgba(18, 18, 18, 0.78)';
        downloadBtn.style.transform = 'scale(1)';
    });

    document.body.appendChild(downloadBtn);

    let activeMedia = null;
    let hideTimeout = null;
    let isDownloading = false;
    let lastMouseX = -1;
    let lastMouseY = -1;

    function positionButton(targetEl) {
        if (!targetEl || !document.contains(targetEl)) {
            hideButton();
            return;
        }
        const rect = targetEl.getBoundingClientRect();
        if (rect.width < 80 || rect.height < 80 || rect.bottom < 0 || rect.top > window.innerHeight) {
            hideButton();
            return;
        }
        const top = Math.max(8, rect.top + 10);
        const left = Math.min(window.innerWidth - 42, rect.right - 42);
        downloadBtn.style.top = `${top}px`;
        downloadBtn.style.left = `${left}px`;
        downloadBtn.style.display = 'flex';
    }

    function hideButton() {
        if (isDownloading) return;
        downloadBtn.style.display = 'none';
        activeMedia = null;
    }

    function scheduleHide() {
        clearTimeout(hideTimeout);
        hideTimeout = setTimeout(() => {
            if (downloadBtn.matches(':hover')) return;
            if (activeMedia && isPointInsideElement(lastMouseX, lastMouseY, activeMedia.targetEl, 16)) {
                return;
            }
            hideButton();
        }, 450);
    }

    downloadBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!activeMedia || isDownloading) return;

        isDownloading = true;
        downloadBtn.innerHTML = ICON_LOADING;

        const finish = (success) => {
            downloadBtn.innerHTML = success ? ICON_CHECK : ICON_DOWNLOAD;
            setTimeout(() => {
                isDownloading = false;
                downloadBtn.innerHTML = ICON_DOWNLOAD;
            }, 1200);
        };

        triggerMediaDownload(activeMedia, finish);
    });

    downloadBtn.addEventListener('pointerenter', () => {
        clearTimeout(hideTimeout);
    });
    downloadBtn.addEventListener('pointerleave', () => {
        scheduleHide();
    });

    function handlePointerMove(e) {
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;

        if (downloadBtn.contains(e.target)) {
            clearTimeout(hideTimeout);
            return;
        }

        if (activeMedia && isPointInsideElement(e.clientX, e.clientY, activeMedia.targetEl, 16)) {
            clearTimeout(hideTimeout);
            positionButton(activeMedia.targetEl);
            return;
        }

        const path = e.composedPath ? e.composedPath() : [];
        const foundMedia = findMediaAtCursor(e.clientX, e.clientY, path);

        if (foundMedia) {
            clearTimeout(hideTimeout);
            activeMedia = foundMedia;
            positionButton(foundMedia.targetEl);
        } else if (activeMedia) {
            scheduleHide();
        }
    }

    window.addEventListener('pointermove', handlePointerMove, { capture: true, passive: true });
    window.addEventListener('mousemove', handlePointerMove, { capture: true, passive: true });

    const boundPlayers = new WeakSet();
    function bindPlayerElement(player) {
        if (!player || boundPlayers.has(player)) return;
        boundPlayers.add(player);

        const activatePlayer = () => {
            const media = extractMediaFromElement(player);
            if (media) {
                clearTimeout(hideTimeout);
                activeMedia = media;
                positionButton(media.targetEl);
            }
        };

        player.addEventListener('pointerenter', activatePlayer, { passive: true });
        player.addEventListener('pointermove', activatePlayer, { passive: true });
        player.addEventListener('mouseenter', activatePlayer, { passive: true });
        player.addEventListener('mousemove', activatePlayer, { passive: true });
        player.addEventListener('pointerleave', scheduleHide, { passive: true });
        player.addEventListener('mouseleave', scheduleHide, { passive: true });
    }

    function scanPlayers(root = document) {
        if (!root.querySelectorAll) return;
        root.querySelectorAll('shreddit-player, shreddit-player-2, video').forEach(bindPlayerElement);
    }

    scanPlayers();
    const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
            for (const node of m.addedNodes) {
                if (node.nodeType === 1) {
                    if (node.matches && node.matches('shreddit-player, shreddit-player-2, video')) {
                        bindPlayerElement(node);
                    }
                    scanPlayers(node);
                }
            }
        }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });

    window.addEventListener('scroll', () => {
        if (activeMedia && downloadBtn.style.display === 'flex') {
            positionButton(activeMedia.targetEl);
        }
    }, { passive: true });

    window.addEventListener('resize', () => {
        if (activeMedia && downloadBtn.style.display === 'flex') {
            positionButton(activeMedia.targetEl);
        }
    }, { passive: true });

    log('Hover icon downloader initialized on:', window.location.href);
})();