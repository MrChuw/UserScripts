// ==UserScript==
// @name         X - Original Image Tools
// @namespace    http://tampermonkey.net/
// @version      1.0.1
// @description  Open original-resolution X images with mouse shortcuts or userscript menu commands.
// @author       MrChuw
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @grant        GM_registerMenuCommand
// @connect      pbs.twimg.com
// @run-at       document-start
// @updateURL    https://github.com/MrChuw/UserScripts/raw/main/scripts/x-original-image-tools.user.js
// @downloadURL  https://github.com/MrChuw/UserScripts/raw/main/scripts/x-original-image-tools.user.js
// ==/UserScript==

(function () {
    "use strict";

    let lastHoveredImgUrl = null;

    // Check whether the image format is available.
    function checkFormatExists(url) {
        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                method: "HEAD",
                url: url,
                onload: (response) => resolve(response.status >= 200 && response.status < 400),
                onerror: () => resolve(false),
            });
        });
    }

    // Resolve an image URL to its original size and source format when possible.
    async function resolveRealImageUrl(rawUrl) {
        try {
            const parsed = new URL(rawUrl);
            if (parsed.hostname !== "pbs.twimg.com" && !parsed.hostname.endsWith(".pbs.twimg.com")) return rawUrl;

            parsed.searchParams.set("name", "orig");

            // Try JPG first.
            parsed.searchParams.set("format", "jpg");
            const jpgUrl = parsed.toString();
            if (await checkFormatExists(jpgUrl)) {
                return jpgUrl;
            }

            // Try PNG next.
            parsed.searchParams.set("format", "png");
            const pngUrl = parsed.toString();
            if (await checkFormatExists(pngUrl)) {
                return pngUrl;
            }

            // Keep the original URL if neither format is available.
            return rawUrl;
        } catch (error) {
            return rawUrl;
        }
    }

    // Find the specific image under the pointer without searching the entire post.
    function getExactTargetImage(target) {
        if (!target) return null;

        if (target.tagName && target.tagName.toLowerCase() === "img") {
            return target.src && target.src.includes("pbs.twimg.com/media/") ? target : null;
        }

        const photoFrame = target.closest(
            [
                'div[style*="aspect-ratio"]',
                'a[href*="/photo/"]',
                'div[data-slot="xds-context-menu-trigger"]',
                ".snap-center",
            ].join(","),
        );

        if (photoFrame) {
            const scope = photoFrame.tagName.toLowerCase() === "a" ? photoFrame.parentElement : photoFrame;
            const img = scope?.querySelector('img[src*="pbs.twimg.com/media/"]');
            if (img) return img;
        }

        return null;
    }

    async function openProcessedImage(rawSrc, activeTab = true) {
        const targetUrl = await resolveRealImageUrl(rawSrc);
        if (typeof GM_openInTab !== "undefined") {
            GM_openInTab(targetUrl, { active: activeTab, insert: true });
        } else {
            window.open(targetUrl, "_blank");
        }
    }

    // Remember the last image under the pointer for the userscript menu commands.
    window.addEventListener(
        "mouseover",
        function (event) {
            const img = getExactTargetImage(event.target);
            if (img && img.src) {
                lastHoveredImgUrl = img.src;
            }
        },
        true,
    );

    // Handle Alt + left click and Alt + right click.
    function handleMouseClick(event) {
        if (!event.altKey) return;
        if (event.button !== 0 && event.button !== 2) return;

        const img = getExactTargetImage(event.target);
        if (!img || !img.src) return;

        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();

        // Left click opens in the foreground; right click opens in the background.
        const openInForeground = event.button === 0;
        openProcessedImage(img.src, openInForeground);
    }

    window.addEventListener("click", handleMouseClick, true);
    window.addEventListener(
        "contextmenu",
        function (event) {
            if (event.altKey) {
                handleMouseClick(event);
            }
        },
        true,
    );

    // Add commands to the Tampermonkey or Violentmonkey menu.
    GM_registerMenuCommand("Open Original Image in Foreground Tab", () => {
        if (!lastHoveredImgUrl) {
            alert("Hover over an image in a post first.");
            return;
        }
        openProcessedImage(lastHoveredImgUrl, true);
    }, "o");

    GM_registerMenuCommand("Open Original Image in Background Tab", () => {
        if (!lastHoveredImgUrl) {
            alert("Hover over an image in a post first.");
            return;
        }
        openProcessedImage(lastHoveredImgUrl, false);
    }, "b");

    GM_registerMenuCommand("Open All Images in Post", async () => {
        if (!lastHoveredImgUrl) {
            alert("Hover over an image in the post first.");
            return;
        }
        const activeHoveredImg = document.querySelector(`img[src="${CSS.escape(lastHoveredImgUrl)}"]`);
        const article = activeHoveredImg?.closest("article");
        if (!article) return;

        const allImgs = Array.from(article.querySelectorAll('img[src*="pbs.twimg.com/media/"]'));
        for (const img of allImgs) {
            await openProcessedImage(img.src, false);
        }
    }, "a");
})();