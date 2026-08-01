/* ═══════════════════════════════════════════════════════
   DishaRanjan – Lions District 3234 D1   app.js  v4
   ✅ Custom CSS 3D page-flip (no library)
   ✅ PDF.js with LOCAL worker + LOCAL cmaps
   ✅ Clickable PDF links (annotation layer)
   ✅ Mobile: single-page + swipe gestures
   ✅ Desktop: two-page spread
   ✅ Full OCR search, PDF bookmarks, QR code, zoom
═══════════════════════════════════════════════════════ */
'use strict';

/* ── PDF.js worker ── */
pdfjsLib.GlobalWorkerOptions.workerSrc = 'lib/pdf.worker.min.js';

/* ══════════════════════════
   CONFIG
══════════════════════════ */
const PDF_SRC        = 'https://pub-722f27095e15439081fa72b950a3722b.r2.dev/output.pdf';
const FLIP_DUR       = 600; // ms
/* Club main pages range — strictly pages 206 to 283 */
const CLUB_PAGE_START = 206;
const CLUB_PAGE_END   = 283;




/* ══════════════════════════
   STATE
══════════════════════════ */
let pdf          = null;
let totalPages   = 0;
let totalSpreads = 0;
let spreadIdx    = 0;
let isFlipping   = false;
let zoomScale    = 1.0;
let pageW        = 0;
let pageH        = 0;
let isMobile     = false;

/* Caches */
const canvasCache = {};  // pageNum → HTMLCanvasElement
const vpCSSCache  = {};  // pageNum → {vpCSS, pdfPage, vp0}
const annotCache  = {};  // pageNum → annotation[]

/* Search */
let searchIdx   = [];
let headingIdx  = []; // [{page, heading, headingLower}] — club name per page
let indexed     = false;
let indexing    = false;
let bookmarkIdx = []; // [{title, titleLower, page}] — built from PDF outline


/* ══════════════════════════
   DOM
══════════════════════════ */
const $  = id => document.getElementById(id);
const splash       = $('splash');
const appEl        = $('app');
const loaderFill   = $('loaderFill');
const loaderText   = $('loaderText');
const book         = $('book');
const pageLeftWrap = $('pageLeftWrap');
const pageLeftInner= $('pageLeftInner');
const pageRightWrap= $('pageRightWrap');
const pageRightInner=$('pageRightInner');
const flipCard     = $('flipCard');
const flipFront    = $('flipFront');
const flipBack     = $('flipBack');
const pageNumEl    = $('pageNum');
const slider       = $('slider');
const zLabel       = $('zLabel');
const searchInput  = $('searchInput');
const searchDrop   = $('searchDrop');
const searchClear  = $('searchClear');
const tocPanel     = $('tocPanel');
const tocBody      = $('tocBody');
const qrModal      = $('qrModal');
const qrCodeDiv    = $('qrCode');
const qrUrlEl      = $('qrUrl');
const overlay      = $('overlay');

/* ══════════════════════════
   SPREAD HELPERS
   Desktop:
     spread 0 → {left:null, right:1}   (cover alone)
     spread k → {left:2k,  right:2k+1}
   Mobile:
     spread 0 → {left:null, right:1}
     spread k → {left:null, right:k+1}
══════════════════════════ */
function spread(idx) {
  if (isMobile) {
    return { left: null, right: Math.min(idx + 1, totalPages) };
  }
  if (idx === 0) return { left: null, right: 1 };
  const l = idx * 2, r = idx * 2 + 1;
  return { left: l <= totalPages ? l : null, right: r <= totalPages ? r : null };
}

function calcTotalSpreads() {
  if (isMobile) return totalPages;
  return 1 + Math.ceil((totalPages - 1) / 2);
}

/* ══════════════════════════
   LAYOUT — page size
══════════════════════════ */
function calcLayout() {
  isMobile = window.innerWidth <= 700;
  const navH   = isMobile ? 50 : 58;
  const footH  = isMobile ? 46 : 50;
  const pad    = isMobile ? 18 : 20;
  const viewportH = (window.visualViewport && window.visualViewport.height) ? window.visualViewport.height : window.innerHeight;
  const availH = viewportH - navH - footH - pad * 2;
  const arrowW = isMobile ? 44 : 120;
  const availW = isMobile
    ? window.innerWidth - arrowW
    : (window.innerWidth - arrowW) / 2;

  let h = Math.min(availH, 780);
  let w = Math.floor(h / 1.414); // A4 ratio
  if (w > availW) { w = Math.floor(availW); h = Math.floor(w * 1.414); }
  w = Math.max(w, 180); h = Math.max(h, 255);
  pageW = w; pageH = h;
}

function applyLayout() {
  const bookW = isMobile ? pageW : pageW * 2;
  book.style.width  = bookW + 'px';
  book.style.height = pageH + 'px';

  pageLeftWrap.style.width  = pageW + 'px';
  pageLeftWrap.style.height = pageH + 'px';
  pageRightWrap.style.width  = pageW + 'px';
  pageRightWrap.style.height = pageH + 'px';

  // Spine only on desktop
  $('spine').style.display = isMobile ? 'none' : '';

  // Left page only on desktop
  pageLeftWrap.style.display = isMobile ? 'none' : '';

  flipCard.style.width  = pageW + 'px';
  flipCard.style.height = pageH + 'px';
}

/* ══════════════════════════
   RENDER PAGE → CANVAS
══════════════════════════ */
async function renderPage(pageNum) {
  if (!pageNum || pageNum < 1 || pageNum > totalPages) return null;
  if (canvasCache[pageNum]) return canvasCache[pageNum];

  const pg  = await pdf.getPage(pageNum);
  const vp0 = pg.getViewport({ scale: 1 });
  const scaleCSS    = Math.min(pageW / vp0.width, pageH / vp0.height);
  const scaleCanvas = scaleCSS * (window.devicePixelRatio || 1);
  const vp          = pg.getViewport({ scale: scaleCanvas });
  const vpCSS       = pg.getViewport({ scale: scaleCSS });

  /* Store for annotation positioning */
  vpCSSCache[pageNum] = { vpCSS, pdfPage: pg, vp0 };

  const cv = document.createElement('canvas');
  cv.width  = Math.ceil(vp.width);
  cv.height = Math.ceil(vp.height);
  cv.style.width  = pageW + 'px';
  cv.style.height = pageH + 'px';
  cv.style.display = 'block';
  cv.style.position = 'relative';
  cv.style.zIndex = '1';
  await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;

  canvasCache[pageNum] = cv;
  return cv;
}

/* Clone canvas so same render can be used in multiple places */
function cloneCanvas(src) {
  if (!src) return null;
  const dst = document.createElement('canvas');
  dst.width = src.width; dst.height = src.height;
  dst.style.cssText = src.style.cssText;
  dst.getContext('2d').drawImage(src, 0, 0);
  return dst;
}

/* ══════════════════════════
   ANNOTATION LAYER (clickable PDF links)
══════════════════════════ */
async function getAnnotations(pageNum) {
  if (annotCache[pageNum]) return annotCache[pageNum];
  if (!vpCSSCache[pageNum]) return [];
  try {
    const { pdfPage } = vpCSSCache[pageNum];
    const annotations = await pdfPage.getAnnotations({ intent: 'display' });
    annotCache[pageNum] = annotations.filter(a => a.subtype === 'Link');
  } catch (_) {
    annotCache[pageNum] = [];
  }
  return annotCache[pageNum];
}

async function buildAnnotLayer(pageNum) {
  const links = await getAnnotations(pageNum);
  if (!links.length && pageNum !== 3) return null;

  const { vpCSS } = vpCSSCache[pageNum];
  const layer = document.createElement('div');
  layer.className = 'annot-layer';
  layer.style.width  = pageW + 'px';
  layer.style.height = pageH + 'px';

  for (const link of links) {
    const [x1, y1, x2, y2] = link.rect;
    // Convert PDF→CSS viewport coords (handles bottom-up→top-down y flip)
    const [ax1, ay1] = vpCSS.convertToViewportPoint(x1, y1);
    const [ax2, ay2] = vpCSS.convertToViewportPoint(x2, y2);

    const left   = Math.min(ax1, ax2);
    const top    = Math.min(ay1, ay2);
    const width  = Math.abs(ax2 - ax1);
    const height = Math.abs(ay2 - ay1);
    if (width < 2 || height < 2) continue;

    const el = document.createElement('div');
    el.className = 'annot-link';
    el.style.left   = left + 'px';
    el.style.top    = top  + 'px';
    el.style.width  = width  + 'px';
    el.style.height = height + 'px';
    el.title = link.url || (link.dest ? 'Jump to page' : '');

    el.addEventListener('click', async (e) => {
      e.stopPropagation();
      try {
        if (link.url) {
          /* External link */
          window.open(link.url, '_blank', 'noopener,noreferrer');
        } else if (link.dest) {
          /* Internal jump */
          let dest = link.dest;
          if (typeof dest === 'string') dest = await pdf.getDestination(dest);
          if (Array.isArray(dest) && dest[0]) {
            const target = await pdf.getPageIndex(dest[0]) + 1;
            toast(`→ Page ${target}`);
            goToPage(target);
          }
        } else if (link.action) {
          const act = link.action;
          if ((act.type === 'GoTo' || act.type === 'GoToR') && act.dest) {
            let dest = act.dest;
            if (typeof dest === 'string') dest = await pdf.getDestination(dest);
            if (Array.isArray(dest) && dest[0]) {
              const target = await pdf.getPageIndex(dest[0]) + 1;
              toast(`→ Page ${target}`);
              goToPage(target);
            }
          } else if (act.type === 'URI') {
            window.open(act.url, '_blank', 'noopener,noreferrer');
          }
        }
      } catch(err) {
        console.warn('Link error:', err);
      }
    });

    layer.appendChild(el);
  }

  /* Custom Index Clickable Links for Page 3 */
  if (pageNum === 3) {
    try {
      const pg = await pdf.getPage(pageNum);
      const tc = await pg.getTextContent();
      for (const item of tc.items) {
        const match = item.str.trim().match(/^0*(\d+)$/);
        if (match) {
          let targetPage = parseInt(match[1], 10);
          if (targetPage <= 59) {
            // +0 offset for pages up to GAT Team
          } else {
            targetPage = targetPage + 3; // +3 offset for pages after GAT Team
          }
          if (targetPage > 0 && targetPage <= totalPages) {
            const tx = item.transform;
            const pdfY = tx[5];
            const itemH = tx[3] || 10;
            
            const [_, cssY1] = vpCSS.convertToViewportPoint(0, pdfY);
            const [__, cssY2] = vpCSS.convertToViewportPoint(0, pdfY + itemH);
            
            const top = Math.min(cssY1, cssY2) - 4;
            const height = Math.abs(cssY2 - cssY1) + 8;
            
            const el = document.createElement('div');
            el.className = 'annot-link';
            el.style.left = '10%'; // span middle of the page
            el.style.top = top + 'px';
            el.style.width = '80%';
            el.style.height = height + 'px';
            el.title = `Jump to page ${targetPage}`;
            
            el.addEventListener('click', (e) => {
              e.stopPropagation();
              toast(`→ Page ${targetPage}`);
              goToPage(targetPage);
            });
            
            layer.appendChild(el);
          }
        }
      }

      // 💡 Alternative for mobile: Giant overlay button to open zoomed index
      if (isMobile) {
        const digitalBtn = document.createElement('button');
        digitalBtn.innerHTML = '🔍 Zoomed Index';
        digitalBtn.style.position = 'absolute';
        digitalBtn.style.bottom = '10%';
        digitalBtn.style.left = '50%';
        digitalBtn.style.transform = 'translateX(-50%)';
        digitalBtn.style.padding = '8px 16px';
        digitalBtn.style.fontSize = '13px';
        digitalBtn.style.fontWeight = '600';
        digitalBtn.style.background = 'rgba(200, 148, 26, 0.9)'; // slightly transparent amber
        digitalBtn.style.color = 'var(--navy)';
        digitalBtn.style.border = 'none';
        digitalBtn.style.borderRadius = '20px';
        digitalBtn.style.boxShadow = '0 2px 8px rgba(0,0,0,0.3)';
        digitalBtn.style.pointerEvents = 'auto';
        digitalBtn.style.zIndex = '100';
        
        digitalBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openZoomedIndex();
        });
        layer.appendChild(digitalBtn);
      }

    } catch (e) {
      console.warn('Index link generation error:', e);
    }
  }

  return layer.childNodes.length ? layer : null;
}

/* ══════════════════════════
   FILL A DIV with canvas + annotations
══════════════════════════ */
async function fillDiv(div, pageNum) {
  div.innerHTML = '';
  div.style.position = 'relative';
  if (!pageNum) { div.style.background = 'var(--cream2)'; return; }

  const spinner = document.createElement('div');
  spinner.className = 'page-loading';
  spinner.innerHTML = '<div class="p-spin"></div>';
  div.appendChild(spinner);

  const cv = await renderPage(pageNum);
  div.innerHTML = '';
  if (!cv) return;

  div.appendChild(cloneCanvas(cv));

  /* Add annotation layer on top */
  const annotLayer = await buildAnnotLayer(pageNum);
  if (annotLayer) div.appendChild(annotLayer);
}

/* ══════════════════════════
   DISPLAY SPREAD (no animation)
══════════════════════════ */
async function displaySpread(idx) {
  const sp = spread(idx);

  if (!isMobile) {
    if (sp.left) {
      pageLeftWrap.style.visibility = 'visible';
      fillDiv(pageLeftInner, sp.left);
    } else {
      pageLeftWrap.style.visibility = 'hidden';
      pageLeftInner.innerHTML = '';
    }
  }

  if (sp.right) {
    pageRightWrap.style.visibility = 'visible';
    fillDiv(pageRightInner, sp.right);
  } else {
    pageRightWrap.style.visibility = 'hidden';
    pageRightInner.innerHTML = '';
  }

  updateFooter(idx);
  preloadAround(idx);
}

function updateFooter(idx) {
  const sp = spread(idx);
  const pages = [sp.left, sp.right].filter(Boolean);
  if (pages.length === 1)      pageNumEl.textContent = `Page ${pages[0]} / ${totalPages}`;
  else if (pages.length === 2) pageNumEl.textContent = `Pages ${pages[0]}–${pages[1]} / ${totalPages}`;
  slider.value = idx;
}

/* ══════════════════════════
   PRELOAD
══════════════════════════ */
function preloadAround(idx, radius = 3) {
  for (let i = Math.max(0, idx - radius); i <= Math.min(totalSpreads - 1, idx + radius); i++) {
    const sp = spread(i);
    if (sp.left  && !canvasCache[sp.left])  renderPage(sp.left);
    if (sp.right && !canvasCache[sp.right]) renderPage(sp.right);
  }
}

/* ══════════════════════════
   FLIP FORWARD  (two-phase: no backface-visibility)
══════════════════════════ */
async function flipForward() {
  if (isFlipping || spreadIdx >= totalSpreads - 1) return;
  isFlipping = true;

  const cur  = spread(spreadIdx);
  const next = spread(spreadIdx + 1);
  const half = Math.round(FLIP_DUR / 2);
  const ease = `cubic-bezier(0.645, 0.045, 0.355, 1.0)`;

  /* Render required pages */
  const [cvCurR, cvNextR, cvNextL] = await Promise.all([
    renderPage(cur.right),
    renderPage(next.right),
    isMobile ? null : renderPage(next.left),
  ]);
  const [aCurR, aNextR, aNextL] = await Promise.all([
    cur.right  ? buildAnnotLayer(cur.right)  : null,
    next.right ? buildAnnotLayer(next.right) : null,
    (!isMobile && next.left) ? buildAnnotLayer(next.left) : null,
  ]);

  if (isMobile) {
    /* ── MOBILE FLIP FORWARD (Single smooth 350ms page-turn) ── */
    /* Stage next page (Page X+1) underneath */
    pageRightInner.innerHTML = '';
    pageRightWrap.style.visibility = cvNextR ? 'visible' : 'hidden';
    if (cvNextR) {
      pageRightInner.appendChild(cloneCanvas(cvNextR));
      if (aNextR) pageRightInner.appendChild(aNextR);
    }

    /* Flip card sits on top with current page (Page X) */
    flipCard.style.cssText = `
      position:absolute; top:0; left:0; z-index:20; overflow:hidden;
      width:${pageW}px; height:${pageH}px;
      transform-origin: left center;
      transform: perspective(1800px) rotateY(0deg);
      transition: none;
      background: var(--cream2);
    `;
    flipFront.innerHTML = '';
    flipFront.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:var(--cream2);';
    if (cvCurR) {
      flipFront.appendChild(cloneCanvas(cvCurR));
      if (aCurR) { aCurR.style.position = 'absolute'; flipFront.appendChild(aCurR); }
    }
    flipCard.classList.remove('hidden');
    void flipCard.offsetHeight;

    /* Single continuous motion: fold current page away to the left (-90deg), revealing Page X+1 */
    const mobileDur = 350;
    flipCard.style.transition = `transform ${mobileDur}ms cubic-bezier(0.4, 0, 0.2, 1)`;
    flipCard.style.transform  = 'perspective(1800px) rotateY(-90deg)';
    await wait(mobileDur);

    /* Settle */
    spreadIdx++;
    flipCard.classList.add('hidden');
    flipCard.style.cssText = '';

  } else {
    /* ── DESKTOP FLIP FORWARD (2-Page Spread) ── */
    pageRightInner.innerHTML = '';
    pageRightWrap.style.visibility = cvNextR ? 'visible' : 'hidden';
    if (cvNextR) {
      pageRightInner.appendChild(cloneCanvas(cvNextR));
      if (aNextR) pageRightInner.appendChild(aNextR);
    }

    flipCard.style.cssText = `
      position:absolute; top:0; left:${pageW}px; z-index:20; overflow:hidden;
      width:${pageW}px; height:${pageH}px;
      transform-origin: left center;
      transform: perspective(2500px) rotateY(0deg);
      transition: none;
      background: var(--cream2);
    `;
    flipFront.innerHTML = '';
    flipFront.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:var(--cream2);';
    if (cvCurR) {
      flipFront.appendChild(cloneCanvas(cvCurR));
      if (aCurR) { aCurR.style.position = 'absolute'; flipFront.appendChild(aCurR); }
    }
    flipCard.classList.remove('hidden');
    void flipCard.offsetHeight;

    /* Phase 1: fold right page to spine (-90deg) */
    flipCard.style.transition = `transform ${half}ms ${ease}`;
    flipCard.style.transform  = 'perspective(2500px) rotateY(-90deg)';
    await wait(half);

    /* Midpoint swap at spine */
    flipCard.style.transition      = 'none';
    flipCard.style.left            = '0px';
    flipCard.style.transformOrigin = 'right center';
    flipCard.style.transform       = 'perspective(2500px) rotateY(90deg)';
    flipFront.innerHTML = '';
    flipFront.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:var(--cream2);';
    if (cvNextL) {
      flipFront.appendChild(cloneCanvas(cvNextL));
      if (aNextL) { aNextL.style.position = 'absolute'; flipFront.appendChild(aNextL); }
    }
    void flipCard.offsetHeight;

    /* Phase 2: unfold new left page from spine (90deg -> 0deg) */
    flipCard.style.transition = `transform ${half}ms ${ease}`;
    flipCard.style.transform  = 'perspective(2500px) rotateY(0deg)';
    await wait(half);

    /* Settle */
    spreadIdx++;
    flipCard.classList.add('hidden');
    flipCard.style.cssText = '';

    pageLeftInner.innerHTML = '';
    if (next.left && cvNextL) {
      pageLeftWrap.style.visibility = 'visible';
      pageLeftInner.appendChild(cloneCanvas(cvNextL));
      if (aNextL) pageLeftInner.appendChild(aNextL);
    } else {
      pageLeftWrap.style.visibility = 'hidden';
    }
  }

  updateFooter(spreadIdx);
  preloadAround(spreadIdx);
  isFlipping = false;
}

/* ══════════════════════════
   FLIP BACKWARD  (two-phase: no backface-visibility)
══════════════════════════ */
async function flipBackward() {
  if (isFlipping || spreadIdx <= 0) return;
  isFlipping = true;

  const cur  = spread(spreadIdx);
  const prev = spread(spreadIdx - 1);
  const half = Math.round(FLIP_DUR / 2);
  const ease = `cubic-bezier(0.645, 0.045, 0.355, 1.0)`;

  const [cvCurR, cvCurL, cvPrevR, cvPrevL] = await Promise.all([
    renderPage(cur.right),
    isMobile ? null : renderPage(cur.left),
    renderPage(prev.right),
    isMobile ? null : renderPage(prev.left),
  ]);
  const [aCurR, aCurL, aPrevR, aPrevL] = await Promise.all([
    cur.right  ? buildAnnotLayer(cur.right)  : null,
    (!isMobile && cur.left)  ? buildAnnotLayer(cur.left)  : null,
    prev.right ? buildAnnotLayer(prev.right) : null,
    (!isMobile && prev.left) ? buildAnnotLayer(prev.left) : null,
  ]);

  if (isMobile) {
    /* ── MOBILE FLIP BACKWARD (Single smooth 350ms page-turn) ── */
    /* Current page (Page X) stays visible underneath */
    pageRightInner.innerHTML = '';
    pageRightWrap.style.visibility = cvCurR ? 'visible' : 'hidden';
    if (cvCurR) {
      pageRightInner.appendChild(cloneCanvas(cvCurR));
      if (aCurR) pageRightInner.appendChild(aCurR);
    }

    /* Flip card holds target page (Page X-1), starting folded open at -90deg on left */
    flipCard.style.cssText = `
      position:absolute; top:0; left:0; z-index:20; overflow:hidden;
      width:${pageW}px; height:${pageH}px;
      transform-origin: left center;
      transform: perspective(1800px) rotateY(-90deg);
      transition: none;
      background: var(--cream2);
    `;
    flipFront.innerHTML = '';
    flipFront.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:var(--cream2);';
    if (cvPrevR) {
      flipFront.appendChild(cloneCanvas(cvPrevR));
      if (aPrevR) { aPrevR.style.position = 'absolute'; flipFront.appendChild(aPrevR); }
    }
    flipCard.classList.remove('hidden');
    void flipCard.offsetHeight;

    /* Single continuous motion: unfold Page X-1 smoothly into view (-90deg -> 0deg) */
    const mobileDur = 350;
    flipCard.style.transition = `transform ${mobileDur}ms cubic-bezier(0.4, 0, 0.2, 1)`;
    flipCard.style.transform  = 'perspective(1800px) rotateY(0deg)';
    await wait(mobileDur);

    /* Settle static page to Page X-1 */
    pageRightInner.innerHTML = '';
    if (cvPrevR) {
      pageRightInner.appendChild(cloneCanvas(cvPrevR));
      if (aPrevR) pageRightInner.appendChild(aPrevR);
    }

    spreadIdx--;
    flipCard.classList.add('hidden');
    flipCard.style.cssText = '';

  } else {
    /* ── DESKTOP FLIP BACKWARD (2-Page Spread) ── */
    pageLeftInner.innerHTML = '';
    if (prev.left && cvPrevL) {
      pageLeftWrap.style.visibility = 'visible';
      pageLeftInner.appendChild(cloneCanvas(cvPrevL));
      if (aPrevL) pageLeftInner.appendChild(aPrevL);
    } else {
      pageLeftWrap.style.visibility = 'hidden';
    }

    flipCard.style.cssText = `
      position:absolute; top:0; left:0; z-index:20; overflow:hidden;
      width:${pageW}px; height:${pageH}px;
      transform-origin: right center;
      transform: perspective(2500px) rotateY(0deg);
      transition: none;
      background: var(--cream2);
    `;
    flipFront.innerHTML = '';
    flipFront.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:var(--cream2);';
    if (cvCurL) {
      flipFront.appendChild(cloneCanvas(cvCurL));
      if (aCurL) { aCurL.style.position = 'absolute'; flipFront.appendChild(aCurL); }
    }
    flipCard.classList.remove('hidden');
    void flipCard.offsetHeight;

    /* Phase 1: fold left page to spine (+90deg) */
    flipCard.style.transition = `transform ${half}ms ${ease}`;
    flipCard.style.transform  = 'perspective(2500px) rotateY(90deg)';
    await wait(half);

    /* Midpoint swap at spine */
    pageRightInner.innerHTML = '';
    pageRightWrap.style.visibility = cvPrevR ? 'visible' : 'hidden';
    if (cvPrevR) {
      pageRightInner.appendChild(cloneCanvas(cvPrevR));
      if (aPrevR) pageRightInner.appendChild(aPrevR);
    }

    flipCard.style.transition      = 'none';
    flipCard.style.left            = pageW + 'px';
    flipCard.style.transformOrigin = 'left center';
    flipCard.style.transform       = 'perspective(2500px) rotateY(-90deg)';
    flipFront.innerHTML = '';
    flipFront.style.cssText = 'position:absolute;inset:0;overflow:hidden;background:var(--cream2);';
    if (cvPrevR) {
      flipFront.appendChild(cloneCanvas(cvPrevR));
      if (aPrevR) { aPrevR.style.position = 'absolute'; flipFront.appendChild(aPrevR); }
    }
    void flipCard.offsetHeight;

    /* Phase 2: unfold prev right page from spine (-90deg -> 0deg) */
    flipCard.style.transition = `transform ${half}ms ${ease}`;
    flipCard.style.transform  = 'perspective(2500px) rotateY(0deg)';
    await wait(half);

    /* Settle */
    spreadIdx--;
    flipCard.classList.add('hidden');
    flipCard.style.cssText = '';
  }

  updateFooter(spreadIdx);
  preloadAround(spreadIdx);
  isFlipping = false;
}


function wait(ms) { return new Promise(r => setTimeout(r, ms)); }

/* ══════════════════════════
   GO TO PAGE / SPREAD
══════════════════════════ */
async function goToPage(pageNum) {
  pageNum = Math.max(1, Math.min(totalPages, pageNum));
  let target = 0;
  for (let i = 0; i < totalSpreads; i++) {
    const sp = spread(i);
    if (sp.left === pageNum || sp.right === pageNum) { target = i; break; }
  }
  spreadIdx = target;
  await displaySpread(spreadIdx);
}

async function goToSpread(idx) {
  idx = Math.max(0, Math.min(totalSpreads - 1, idx));
  spreadIdx = idx;
  await displaySpread(spreadIdx);
}

/* ══════════════════════════
   NAVIGATION CONTROLS
══════════════════════════ */
$('prevBtn').addEventListener('click', flipBackward);
$('nextBtn').addEventListener('click', flipForward);

document.addEventListener('keydown', e => {
  if (document.activeElement === searchInput) return;
  if (e.key === 'ArrowRight' || e.key === 'PageDown') { e.preventDefault(); flipForward();  }
  if (e.key === 'ArrowLeft'  || e.key === 'PageUp')   { e.preventDefault(); flipBackward(); }
  if (e.key === 'Home') goToSpread(0);
  if (e.key === 'End')  goToSpread(totalSpreads - 1);
});

let sliderTimer = null;
slider.addEventListener('input', () => {
  const targetIdx = parseInt(slider.value);
  updateFooter(targetIdx);
  clearTimeout(sliderTimer);
  sliderTimer = setTimeout(() => {
    goToSpread(targetIdx);
  }, 80);
});
slider.addEventListener('change', () => {
  clearTimeout(sliderTimer);
  goToSpread(parseInt(slider.value));
});

/* ── Touch swipe ── */
let touchX0 = 0;
const stage = $('stage');
stage.addEventListener('touchstart', e => { touchX0 = e.touches[0].clientX; }, { passive: true });
stage.addEventListener('touchend',   e => {
  const dx = e.changedTouches[0].clientX - touchX0;
  if (Math.abs(dx) > 45) dx < 0 ? flipForward() : flipBackward();
});

/* ══════════════════════════
   ZOOM
══════════════════════════ */
$('zIn').addEventListener('click',  () => { zoomScale = Math.min(+(zoomScale+.15).toFixed(2), 2.5); applyZoom(); });
$('zOut').addEventListener('click', () => { zoomScale = Math.max(+(zoomScale-.15).toFixed(2), 0.4); applyZoom(); });
function applyZoom() {
  book.style.transform = `scale(${zoomScale})`;
  book.style.transformOrigin = 'center center';
  zLabel.textContent = Math.round(zoomScale * 100) + '%';
}

/* ══════════════════════════
   FULLSCREEN
══════════════════════════ */
$('fsBtn').addEventListener('click', () => {
  if (!document.fullscreenElement) document.documentElement.requestFullscreen();
  else document.exitFullscreen();
});

/* ══════════════════════════
   BOOKMARKS / TOC
══════════════════════════ */
const MAIN_SECTIONS = [
  { title: "District 3234 D-1 Directory — Disha Ranjan", page: 1 },
  { title: "Index / Contents", page: 3 },
  { title: "District PRO's Desk", page: 9 },
  { title: "International President", page: 23 },
  { title: "District Governor", page: 41 },
  { title: "Past District Governors", page: 67 },
  { title: "Region & Zone Chairpersons", page: 103 },
  { title: "Micro Cabinet Officers", page: 123 },
  { title: "Kitchen Cabinet Officers", page: 142 },
  { title: "Cabinet Officers", page: 150 },
  { title: "Club Directory (A–Z)", page: 206 }
];

$('tocBtn').addEventListener('click', () =>
  tocPanel.classList.contains('hidden') ? openTOC() : closeTOC());
$('tocClose').addEventListener('click', closeTOC);
overlay.addEventListener('click', () => { closeTOC(); closeQR(); });

function openTOC(showClubs = true) { 
  tocPanel.classList.remove('hidden'); 
  overlay.classList.remove('hidden'); 
  const wrap = document.getElementById('tocClubsWrapper');
  if (wrap) wrap.style.display = showClubs ? 'block' : 'none';
}
function closeTOC() { tocPanel.classList.add('hidden');    overlay.classList.add('hidden');    }

function getClubList() {
  const seenPages = new Set();
  const list = [];

  for (const h of headingIdx) {
    if (h.page >= CLUB_PAGE_START && h.page <= CLUB_PAGE_END && !seenPages.has(h.page)) {
      seenPages.add(h.page);
      list.push({ title: h.heading, page: h.page });
    }
  }

  list.sort((a, b) => a.page - b.page);
  return list;
}

/* Exact list of all 78 club titles for pages 205-282 */
const CLUB_TITLES = [
  "Lions Club of Akkalkot", // Page 205
  "Lions Club of Akluj", // Page 206
  "Lions Club of Atpadi United", // Page 207
  "Lions Club of Baramati", // Page 208
  "Lions Club of Barshi", // Page 209
  "Lions Club of Barshi Royal", // Page 210
  "Lions Club of Barshi Town", // Page 211
  "Lions Club of Barshi Town Tejaswini", // Page 212
  "Lions Club of Barshi Town Youth", // Page 213
  "Lions Club of Barshi Unique Year", // Page 214
  "Lions Club of Chiplun", // Page 215
  "Lions Club of Chiplun Galaxy", // Page 216
  "Lions Club of Chiplun Ideal", // Page 217
  "Lions Club of Chiplun Unity", // Page 218
  "Lions Club of Dapoli", // Page 219
  "Lions Club of Devrukh", // Page 220
  "Lions Club of Gadhinglaj Nadives Patil Galli", // Page 221
  "Lions Club of Gadhinglaj Royal", // Page 222
  "Lions Club of Guhagar City", // Page 223
  "Lions Club of Hatkhamba Royal", // Page 224
  "Lions Club of Hupari", // Page 225
  "Lions Club of Karad Nakshatra", // Page 226
  "Lions Club of Ichalkaranui Pride", // Page 227
  "Lions Club of Islampur", // Page 228
  "Lions Club of Jath", // Page 229
  "Lions Club of Jaysingpur City", // Page 230
  "Lions Club of Jaysingpur Royal", // Page 231
  "Lions Club of Kankawali", // Page 232
  "Lions Club of Karad", // Page 233
  "Lions Club of Karad City", // Page 234
  "Lions Club of Karad Main", // Page 235
  "Lions Club of Karad Main (Part 2)", // Page 236
  "Lions Club of Khanapur", // Page 237
  "Lions Club of Khed City", // Page 238
  "Lions Club of Khed Star", // Page 239
  "Lions Club of Khidrapur Manjari Royal &", // Page 240
  "Lions Club of Kodoli", // Page 241
  "Lions Club of Kolhapur", // Page 242
  "Lions Club of Kolhapur City", // Page 243
  "Lions Club of Kolhapur Rajarampuri", // Page 244
  "Lions Club of Kolhapur West", // Page 245
  "Lions Club of Kudal Sindhudurg", // Page 246
  "Lions Club of Kurundwad", // Page 247
  "Lions Club of Lote", // Page 248
  "Lions Club of Malvan", // Page 249
  "Lions Club of Masur", // Page 250
  "Lions Club of New Ratnagiri", // Page 251
  "Lions Club of Pandharpur", // Page 252
  "Lions Club of Pandharpur Dream", // Page 253
  "Lions Club of Phaltan", // Page 254
  "Lions Club of Phaltan Platinum", // Page 255
  "Lions Club of Phaltan Platinum Star", // Page 256
  "Lions Club of Phaltan Platinum Star (Part 2)", // Page 257
  "Lions Club of Ratnagiri", // Page 258
  "Lions Club of Sangli City", // Page 259
  "Lions Club of Sangali Umadi Pride", // Page 260
  "Lions Club of Sangmeshwar", // Page 261
  "Lions Club of Sangola", // Page 262
  "Lions Club of Satara Ajinkya", // Page 263
  "Lions Club of Satara Camp", // Page 264
  "Lions Club of Satara Janseva", // Page 265
  "Lions Club of Satara Midc", // Page 266
  "Lions Club of Satara United", // Page 267
  "Lions Club of Satara Sahyadri", // Page 268
  "Lions Club of Sawantwadi", // Page 269
  "Lions Club of Sawantwadi Royal", // Page 270
  "Lions Club of Sawarde", // Page 271
  "Lions Club of Sawarde Ideal", // Page 272
  "Lions Club of Solapur", // Page 273
  "Lions Club of Solapur Central", // Page 274
  "Lions Club of Solapur City", // Page 275
  "Lions Club of Solapur Metro", // Page 276
  "Lions Club of Solapur Mid Town", // Page 277
  "Lions Club of Solapur Twin City", // Page 278
  "Lions Club of Solapur Twin City B Wing", // Page 279
  "Lions Club of Umadi", // Page 280
  "Lions Club of Umadi Grapes City", // Page 281
  "Lions Club of Vita Gold", // Page 282
];

/* Fast mapping of ALL 78 club pages using explicit titles */
async function scanClubPages() {
  headingIdx = [];
  for (let i = CLUB_PAGE_START; i <= CLUB_PAGE_END; i++) {
    const title = CLUB_TITLES[i - CLUB_PAGE_START];
    headingIdx.push({
      page: i,
      heading: title,
      headingLower: title.toLowerCase()
    });
  }
}




async function loadTOC() {
  try {
    tocBody.innerHTML = '';

    /* 1. Main Directory Sections */
    for (const sec of MAIN_SECTIONS) {
      const div = document.createElement('div');
      div.className = 'toc-item';
      div.innerHTML = `
        <div class="toc-dot"></div>
        <span class="toc-label">${esc(sec.title)}</span>
        <span class="toc-pg">p.${sec.page}</span>
      `;
      div.addEventListener('click', () => { goToPage(sec.page); closeTOC(); });
      tocBody.appendChild(div);
    }

    /* 2. Club Directory (Direct list of all clubs) */
    const clubs = getClubList();
    if (clubs.length > 0) {
      const clubsWrapper = document.createElement('div');
      clubsWrapper.id = 'tocClubsWrapper';
      
      const divider = document.createElement('div');
      divider.className = 'toc-divider';
      divider.textContent = 'Clubs Directory';
      clubsWrapper.appendChild(divider);

      for (const club of clubs) {
        const div = document.createElement('div');
        div.className = 'toc-item toc-item-club';
        div.innerHTML = `
          <div class="toc-dot club-dot"></div>
          <span class="toc-label">${esc(club.title)}</span>
          <span class="toc-pg">p.${club.page}</span>
        `;
        div.addEventListener('click', () => { goToPage(club.page); closeTOC(); toast(`Opening ${club.title}`); });
        clubsWrapper.appendChild(div);
      }
      
      tocBody.appendChild(clubsWrapper);
    }
  } catch (e) {
    console.error('loadTOC:', e);
  }
}

/* ══════════════════════════
   BOOKMARK INDEX  (club-name → page)
   Flattens the PDF outline into a fast lookup array.
   Used by search to identify club-name queries.
══════════════════════════ */
async function buildBookmarkIndex() {
  try {
    const outline = await pdf.getOutline();
    if (!outline || !outline.length) return;
    bookmarkIdx = [];
    await flattenOutline(outline);
    console.log(`Bookmark index: ${bookmarkIdx.length} entries`);
  } catch(e) {
    console.warn('buildBookmarkIndex:', e);
  }
}

async function flattenOutline(items) {
  for (const item of items) {
    let pageNum = null;
    try {
      if (item.dest) {
        let d = typeof item.dest === 'string' ? await pdf.getDestination(item.dest) : item.dest;
        if (Array.isArray(d) && d[0]) pageNum = await pdf.getPageIndex(d[0]) + 1;
      }
    } catch(_) {}
    const title = (item.title || '').trim();
    if (title && pageNum) {
      bookmarkIdx.push({ title, titleLower: title.toLowerCase(), page: pageNum });
    }
    if (item.items && item.items.length) await flattenOutline(item.items);
  }
}


/* ══════════════════════════
   SEARCH (three-tier: bookmarks → club headings → full text)
══════════════════════════ */

/* Extract the Lions club name from text/title.
   Returns normalized string like "Lions Club of Barshi Royal" or null if not a club. */
function extractClubName(rawText) {
  if (!rawText) return null;
  const t = rawText.replace(/\s+/g, ' ');

  // Match English: LIONS CLUB ... or LEO - LIONS CLUB ...
  const mEng = t.match(/(?:LEO\s*-\s*)?LIONS\s+CLUB\s+(?:OF\s+)?([A-Za-z0-9 &'\-\.]{2,45})/i);
  if (mEng) {
    let name = mEng[1].trim();
    name = name.split(/\b(?:CLUB|CHARTER|MEMBER|SPONSOR|REGION|ZONE|EE|NO|DISTRICT|L\.Y|PRESIDENT|SECRETARY|TREASURER|LION|OCCUPATION|SATISFACTION|BERE|SERE|\d{3,})\b/i)[0].trim();
    name = name.replace(/[^\w\s&'\-\.].*$/, '').trim();

    // Clean OCR typos
    name = name.replace(/Ichalkaranuji/i, 'Ichalkaranji')
               .replace(/Ichalkarangi/i, 'Ichalkaranji')
               .replace(/Jaysingpur Cit$/i, 'Jaysingpur City')
               .replace(/Hupari En$/i, 'Hupari')
               .replace(/Islampur A$/i, 'Islampur')
               .replace(/Karad If A$/i, 'Karad')
               .replace(/Satara Jansev A 3 Year$/i, 'Satara Janseva')
               .replace(/Sagnali/i, 'Barshi');

    if (name.length >= 2) {
      const title = name.split(' ').map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
      return 'Lions Club of ' + title;
    }
  }

  // Match Marathi: लायन्स क्लब ...
  const mMar = t.match(/लायन्स\s+क्लब\s+(?:ऑफ़|ऑफ\s+)?([^\s\d,]+(?:\s+[^\s\d,]+){0,3})/);
  if (mMar) {
    const name = mMar[1].trim();
    if (name.length >= 2) return 'लायन्स क्लब ' + name;
  }

  return null;
}


/* Specific advertisement page numbers to exclude from search */
const EXCLUDED_AD_PAGES = [
  3, 54, 60, 78, 130, 138, 146, 202,
  294, 295, 296, 297, 298, 299, 300, 301, 302, 303, 304, 305, 306, 307, 308, 309, 310, 311, 312, 313, 314, 315, 316, 317, 318, 319, 320
]; 

/* Helper to slice off bottom-half ad sections from partially-ad pages */
function truncateAdText(pageNumber, text) {
  if (!text) return text;

  if (pageNumber === 53) {
    /* Page 53: keep upper section, strip from 'WITH BEST COMPLIMENTS' */
    const idx = text.search(/WITH\s+BEST\s+COMPLIMENTS|WITH\s+COMPLIMENTS|BEST\s+COMPLIMENTS/i);
    if (idx > 0) return text.slice(0, idx).trim();
  }

  if (pageNumber === 86) {
    /* Page 86: keep upper section, strip bottom-half Marathi ad section */
    const idx = text.search(/शुभेच्छुक|सस्नेह|WITH\s+BEST\s+COMPLIMENTS|WITH\s+COMPLIMENTS|BEST\s+COMPLIMENTS/i);
    if (idx > 0) return text.slice(0, idx).trim();
  }

  return text;
}

async function buildIndex() {
  if (indexed || indexing) return;
  indexing = true;
  searchIdx = [];

  for (let i = 1; i <= totalPages; i++) {
    if (EXCLUDED_AD_PAGES.includes(i)) continue;
    try {
      const pg = await pdf.getPage(i);
      const tc = await pg.getTextContent();
      const itemsText = [];
      for (const item of tc.items) {
        if (item && item.str) itemsText.push(item.str);
      }
      const tx = itemsText.join(' ').replace(/\s+/g, ' ').trim();
      if (!tx) continue;

      const cleanTx = truncateAdText(i, tx);
      if (cleanTx) {
        searchIdx.push({ page: i, text: cleanTx });
      }
    } catch(err) {
      console.warn(`buildIndex page ${i} error:`, err);
    }
  }

  indexed = true;
  indexing = false;
  console.log(`Search index ready: ${searchIdx.length} pages indexed.`);
}

searchInput.addEventListener('focus', () => buildIndex(), { once: true });

let st;
searchInput.addEventListener('input', () => {
  const q = searchInput.value.trim();
  searchClear.classList.toggle('hidden', !q);
  clearTimeout(st);
  if (!q) { hideDrop(); return; }
  st = setTimeout(() => doSearch(q), 280);
});
searchClear.addEventListener('click', () => { searchInput.value=''; searchClear.classList.add('hidden'); hideDrop(); });
searchInput.addEventListener('keydown', e => {
  if (e.key === 'Enter') doSearch(searchInput.value.trim());
  if (e.key === 'Escape') { searchInput.value=''; hideDrop(); }
});
searchInput.addEventListener('blur', () => { window.scrollTo(0, 0); });
document.addEventListener('click', e => { if (!e.target.closest('.search-wrap')) hideDrop(); });

function doSearch(q) {
  if (!q) return;
  const ql = q.toLowerCase().trim();
  const words = ql.split(/\s+/).filter(Boolean);

  /* ── TIER 1: Bookmarks — filtered to club page range [208–280] ── */
  if (bookmarkIdx.length > 0) {
    const bmHits = bookmarkIdx.filter(b =>
      words.every(w => b.titleLower.includes(w)) &&
      b.page >= CLUB_PAGE_START && b.page <= CLUB_PAGE_END
    );
    if (bmHits.length > 0) {
      showDrop(bmHits.slice(0, 28).map(b => ({ page: b.page, snip: b.title, q, isClub: true })));
      return;
    }
  }

  /* ── TIER 2: OCR club headings — filtered to club page range [208–280] ── */
  if (headingIdx.length > 0) {
    const hdHits = headingIdx.filter(h =>
      words.every(w => h.headingLower.includes(w)) &&
      h.page >= CLUB_PAGE_START && h.page <= CLUB_PAGE_END
    );
    if (hdHits.length > 0) {
      showDrop(hdHits.slice(0, 28).map(h => ({ page: h.page, snip: h.heading, q, isClub: true })));
      return;
    }
  }

  /* ── TIER 3: Full OCR text (supports multi-word matching like 'rahul doshi') ── */
  if (!indexed) {
    showDrop([{ info:true, text:'⏳ Building search index… please wait 2 seconds.' }]);
    if (!indexing) {
      buildIndex().then(() => doSearch(q));
    } else {
      /* Re-check in 500ms */
      setTimeout(() => doSearch(q), 500);
    }
    return;
  }

  const hits = [];
  for (const e of searchIdx) {
    const lowerText = e.text.toLowerCase();
    const allMatch  = words.every(w => lowerText.includes(w));
    if (!allMatch) continue;

    /* Find snippet around first word */
    const firstWordIdx = lowerText.indexOf(words[0]);
    const s  = Math.max(0, firstWordIdx - 45);
    const en = Math.min(e.text.length, firstWordIdx + 110);
    hits.push({ page: e.page, snip: e.text.slice(s, en), q: words[0] });
    if (hits.length >= 28) break;
  }
  showDrop(hits.length ? hits : [{ info:true, text:`No results for "${esc(q)}"` }]);
}

function hilite(text, q) {
  return text.replace(new RegExp('('+q.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+')','gi'),'<mark>$1</mark>');
}
function showDrop(hits) {
  searchDrop.innerHTML = ''; searchDrop.classList.remove('hidden');
  for (const h of hits) {
    const d = document.createElement('div');
    if (h.info) {
      d.className = 's-empty'; d.textContent = h.text;
    } else if (h.isClub) {
      /* Club page result — show badge + bold club name */
      d.className = 's-item s-item-club';
      d.innerHTML = `
        <div class="s-club-badge">📑 Club Page · p.${h.page}</div>
        <div class="s-txt s-club-name">${hilite(esc(h.snip), h.q)}</div>
      `;
      d.addEventListener('click', () => { goToPage(h.page); hideDrop(); toast(`Opening ${h.snip}`); });
    } else {
      /* Person / general result — show context snippet */
      d.className = 's-item';
      d.innerHTML = `<div class="s-pg">Page ${h.page}</div><div class="s-txt">…${hilite(esc(h.snip),h.q)}…</div>`;
      d.addEventListener('click', () => { goToPage(h.page); hideDrop(); toast(`Jumped to page ${h.page}`); });
    }
    searchDrop.appendChild(d);
  }
}
function hideDrop() { searchDrop.classList.add('hidden'); searchDrop.innerHTML=''; }


/* ══════════════════════════
   QR CODE
══════════════════════════ */
$('qrBtn').addEventListener('click', () => {
  qrModal.classList.remove('hidden');
  if (!qrCodeDiv.hasChildNodes()) {
    const url = window.location.href;
    qrUrlEl.textContent = url;
    new QRCode(qrCodeDiv, { text:url, width:190, height:190, colorDark:'#0E0E1E', colorLight:'#fff', correctLevel:QRCode.CorrectLevel.H });
  }
});
$('qrClose').addEventListener('click', closeQR);
$('qrBg').addEventListener('click', closeQR);
function closeQR() { qrModal.classList.add('hidden'); }
$('copyBtn').addEventListener('click', () => {
  navigator.clipboard.writeText(window.location.href)
    .then(() => { $('copyBtn').textContent='✅ Copied!'; setTimeout(()=>{ $('copyBtn').textContent='📋 Copy Link'; },2000); })
    .catch(() => toast('Copy URL from the address bar'));
});

/* ══════════════════════════
   UTILITIES
══════════════════════════ */
function esc(s){ return String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }
function toast(msg) {
  const t = document.createElement('div');
  t.className='toast'; t.textContent=msg;
  document.body.appendChild(t);
  setTimeout(()=>t.remove(), 2200);
}
function setProgress(pct, label) {
  loaderFill.style.width = pct+'%';
  if (label) loaderText.textContent = label;
}

/* ══════════════════════════
   MAIN INIT
══════════════════════════ */
async function init() {
  try {
    setProgress(5, 'Opening PDF…');

    const task = pdfjsLib.getDocument({
      url:                 PDF_SRC,
      cMapUrl:             'lib/cmaps/',
      cMapPacked:          true,
      standardFontDataUrl: 'lib/standard_fonts/',
      disableAutoFetch:    true,
      disableStream:       false,
      rangeChunkSize:      65536, // 64KB chunks: streams page data on-demand for instant load
    });

    task.onProgress = ({ loaded, total }) => {
      if (total > 0) {
        const p = Math.round(loaded / total * 65);
        setProgress(5 + p, `Loading PDF… ${5 + p}%`);
      }
    };

    pdf          = await task.promise;
    totalPages   = pdf.numPages;

    setProgress(75, 'Calculating layout…');
    calcLayout();
    applyLayout();
    totalSpreads = calcTotalSpreads();

    slider.max   = totalSpreads - 1;
    slider.value = 0;

    setProgress(85, 'Rendering cover…');
    await displaySpread(0);

    setProgress(93, 'Loading bookmarks & club directory…');
    /* Run outline parsing & fast scan of club pages 203-281 in parallel */
    await Promise.all([loadTOC(), buildBookmarkIndex(), scanClubPages()]);
    await loadTOC();

    /* Full-text index for person search — start immediately */
    buildIndex();

    setProgress(100, 'Ready!');
    splashReady = true;

    /* Hide loader progress bar and reveal glowing "Click anywhere to Open Directory →" button */
    const splashLoader = $('splashLoader');
    const splashContinueBtn = $('splashContinueBtn');
    if (splashLoader) splashLoader.classList.add('hidden');
    if (splashContinueBtn) splashContinueBtn.classList.remove('hidden');

  } catch (err) {
    console.error('Init error:', err);
    const msg = err?.message || String(err);
    setProgress(100, '❌ ' + msg);
    loaderFill.style.background = '#ff4444';
    loaderText.style.color = '#ff9999';
    loaderText.style.fontSize = '11px';
    loaderText.style.maxWidth = '320px';
    loaderText.style.textAlign = 'center';
  }
}

/* ══════════════════════════
   SPLASH & WELCOME SCREEN NAVIGATION
══════════════════════════ */
let splashReady = false;

function openDirectory() {
  if (!splashReady) return;
  splash.style.transition = 'opacity .5s ease';
  splash.style.opacity = '0';
  setTimeout(() => {
    splash.classList.add('hidden');
    appEl.classList.remove('hidden');
    goToPage(1); // Reset to Cover Page
    try { window.history.pushState({ screen: 'directory' }, ''); } catch(_) {}
  }, 500);
}

function showWelcomeScreen() {
  splash.classList.remove('hidden');
  splash.style.transition = 'opacity .5s ease';
  requestAnimationFrame(() => {
    splash.style.opacity = '1';
  });
}

splash.addEventListener('click', () => {
  if (splashReady) openDirectory();
});

const navLogo = $('navLogo');
if (navLogo) {
  navLogo.addEventListener('click', () => {
    showWelcomeScreen();
  });
}

window.addEventListener('popstate', (e) => {
  if (!splash.classList.contains('hidden')) {
    openDirectory();
  } else {
    showWelcomeScreen();
  }
});

/* Handle resize (switch between mobile/desktop) */
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(async () => {
    const wasMobile = isMobile;
    calcLayout();
    if (wasMobile !== isMobile) {
      Object.keys(canvasCache).forEach(k => delete canvasCache[k]);
      Object.keys(vpCSSCache).forEach(k => delete vpCSSCache[k]);
      Object.keys(annotCache).forEach(k => delete annotCache[k]);
      totalSpreads = calcTotalSpreads();
      slider.max = totalSpreads - 1;
      spreadIdx = 0;
    }
    applyLayout();
    if (pdf) await displaySpread(Math.min(spreadIdx, totalSpreads - 1));
  }, 300);
});

/* ══════════════════════════
   ZOOMED INDEX MODAL (Mobile Feature)
══════════════════════════ */
async function openZoomedIndex() {
  const modal = document.createElement('div');
  modal.className = 'modal-bg';
  modal.style.zIndex = '9999';
  modal.style.display = 'flex';
  modal.style.flexDirection = 'column';
  modal.style.alignItems = 'center';
  modal.style.justifyContent = 'center';
  modal.style.padding = '20px';

  const containerWrap = document.createElement('div');
  containerWrap.style.width = '100%';
  containerWrap.style.height = '100%';
  containerWrap.style.position = 'relative';
  containerWrap.style.background = '#fff';
  containerWrap.style.borderRadius = '12px';
  containerWrap.style.overflow = 'hidden';
  containerWrap.style.display = 'flex';
  containerWrap.style.flexDirection = 'column';

  const header = document.createElement('div');
  header.style.padding = '14px';
  header.style.background = 'var(--navy)';
  header.style.color = 'var(--cream)';
  header.style.display = 'flex';
  header.style.justifyContent = 'space-between';
  header.style.alignItems = 'center';
  header.innerHTML = '<span style="font-weight:bold;font-size:16px;">Scroll & Tap</span>';
  
  const closeBtn = document.createElement('button');
  closeBtn.innerHTML = 'Close';
  closeBtn.style.background = 'var(--amber)';
  closeBtn.style.color = '#000';
  closeBtn.style.border = 'none';
  closeBtn.style.padding = '6px 14px';
  closeBtn.style.borderRadius = '16px';
  closeBtn.style.fontWeight = 'bold';
  closeBtn.addEventListener('click', () => modal.remove());
  header.appendChild(closeBtn);

  const container = document.createElement('div');
  container.style.flex = '1';
  container.style.overflow = 'auto'; // allow scrolling
  container.style.position = 'relative';
  container.style.touchAction = 'pan-y pan-x';

  containerWrap.appendChild(header);
  containerWrap.appendChild(container);
  modal.appendChild(containerWrap);
  document.body.appendChild(modal);

  // Show a loading text while rendering
  const loadTxt = document.createElement('div');
  loadTxt.textContent = 'Loading Zoomed Index...';
  loadTxt.style.padding = '20px';
  loadTxt.style.color = '#000';
  container.appendChild(loadTxt);

  try {
    const pg = await pdf.getPage(3);
    const vp = pg.getViewport({ scale: 2.2 }); 
    
    const cv = document.createElement('canvas');
    cv.width = vp.width;
    cv.height = vp.height;
    cv.style.display = 'block';
    cv.style.width = vp.width + 'px';
    cv.style.height = vp.height + 'px';
    
    await pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    
    loadTxt.remove();
    container.appendChild(cv);

    // Add clickable links
    const tc = await pg.getTextContent();
    for (const item of tc.items) {
      const match = item.str.trim().match(/^0*(\d+)$/);
      if (match) {
        let targetPage = parseInt(match[1], 10);
        if (targetPage <= 59) {
          // +0 offset for pages up to GAT Team
        } else {
          targetPage = targetPage + 3; // +3 offset for pages after GAT Team
        }
        if (targetPage > 0 && targetPage <= totalPages) {
          const tx = item.transform;
          const pdfY = tx[5];
          const itemH = tx[3] || 10;
          
          const [_, cssY1] = vp.convertToViewportPoint(0, pdfY);
          const [__, cssY2] = vp.convertToViewportPoint(0, pdfY + itemH);
          
          const top = Math.min(cssY1, cssY2) - 6;
          const height = Math.abs(cssY2 - cssY1) + 12;
          
          const el = document.createElement('div');
          el.style.position = 'absolute';
          el.style.left = '4%';
          el.style.top = top + 'px';
          el.style.width = '92%';
          el.style.height = height + 'px';
          el.style.background = 'rgba(200, 148, 26, 0.15)'; 
          el.style.border = '1px solid rgba(200, 148, 26, 0.4)';
          el.style.borderRadius = '6px';
          
          el.addEventListener('touchstart', () => el.style.background = 'rgba(200, 148, 26, 0.4)', {passive: true});
          el.addEventListener('touchend', () => el.style.background = 'rgba(200, 148, 26, 0.15)', {passive: true});
          
          el.addEventListener('click', (e) => {
            e.stopPropagation();
            modal.remove();
            toast(`→ Page ${targetPage}`);
            goToPage(targetPage);
          });
          
          container.appendChild(el);
        }
      }
    }
  } catch(e) {
    console.error(e);
    loadTxt.textContent = 'Error loading index.';
  }
}

window.addEventListener('DOMContentLoaded', init);
