(() => {
  'use strict';

  if (document.querySelector('#start-model')) setupViewer();
  setupGallery();

  function setupViewer() {
    const start = document.querySelector('#start-model');
    const entry = document.querySelector('#scene-entry');
    const scene = document.querySelector('#scene');
    const viewport = scene.parentElement;
    const still = document.querySelector('#still');
    const status = document.querySelector('#status');
    const note = document.querySelector('#view-note');
    const presets = [...document.querySelectorAll('[data-view]')];
    let selected = presets[0];

    for (const preset of presets) {
      preset.addEventListener('click', () => {
        if (!['preview', 'loading'].includes(viewport.dataset.state)) return;
        selected = preset;
        for (const button of presets) button.setAttribute('aria-pressed', String(button === preset));
        still.src = preset.querySelector('img').dataset.preview;
        still.alt = `${preset.querySelector('strong').textContent} at ${scene.dataset.subject ?? 'Bhojeshwar Temple'}`;
        note.textContent = preset.dataset.note;
      });
    }

    function loadScript(source) {
      return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = source;
        script.onload = () => { script.remove(); resolve(); };
        script.onerror = () => { script.remove(); reject(new Error(`Failed to load ${source}`)); };
        document.head.append(script);
      });
    }

    start.hidden = false;
    for (const link of document.querySelectorAll('[data-open-twin]')) {
      link.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        if (viewport.dataset.state === 'preview') start.click();
      });
    }
    start.addEventListener('click', async () => {
      const startedFromKeyboard = start.matches(':focus-visible');
      start.disabled = true;
      entry.hidden = true;
      status.hidden = false;
      status.textContent = 'Loading the digital twin…';
      viewport.dataset.state = 'loading';

      const observer = new MutationObserver(() => {
        if (viewport.dataset.state === 'loading') return;
        observer.disconnect();
        if (viewport.dataset.state === 'ready') {
          still.hidden = true;
          if (startedFromKeyboard && document.activeElement === document.body) scene.focus({ preventScroll: true });
        }
        selected.click();
      });
      observer.observe(viewport, { attributes: true, attributeFilter: ['data-state'] });

      try {
        await loadScript(start.dataset.packet ?? 'assets/scene-data.js');
        scene.hidden = false;
        await loadScript('assets/viewer.js?v=exhibition-1');
      } catch (error) {
        observer.disconnect();
        scene.hidden = true;
        entry.hidden = false;
        start.disabled = false;
        status.textContent = 'The model could not load. Choose a viewpoint to continue with still images.';
        viewport.dataset.state = 'preview';
        console.error(error);
      }
    });
  }

  function setupGallery() {
    const photo = document.querySelector('#photo-dialog');
    if (typeof photo?.showModal !== 'function') return;
    const photoTitle = document.querySelector('#photo-title');
    const photoImage = photo.querySelector('img');
    const photoZoom = document.querySelector('#photo-zoom');
    const photoScroll = document.querySelector('#photo-scroll');
    const setPhotoZoom = zoomed => {
      photoZoom.setAttribute('aria-pressed', String(zoomed));
      photoScroll.classList.toggle('is-zoomed', zoomed);
      photoScroll.scrollTo(0, 0);
    };
    photoZoom.addEventListener('click', () => setPhotoZoom(photoZoom.getAttribute('aria-pressed') === 'false'));
    for (const link of document.querySelectorAll('[data-lightbox]')) {
      link.addEventListener('click', event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        photoTitle.textContent = link.dataset.lightbox;
        photoImage.src = link.href;
        photoImage.alt = link.querySelector('img').alt;
        setPhotoZoom(false);
        photo.showModal();
      });
    }
  }
})();
