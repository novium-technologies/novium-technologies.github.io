/* Novium landing page | Navigation and small enhancements */
(function () {
  const menuButton = document.querySelector('.menu-toggle');
  const navigation = document.querySelector('#main-nav');
  const year = document.querySelector('#year');

  // Keep the footer year current without needing an annual edit.
  if (year) year.textContent = new Date().getFullYear();

  // Mobile navigation: close on link selection, Escape, or outside click.
  if (menuButton && navigation) {
    const closeMenu = () => {
      menuButton.setAttribute('aria-expanded', 'false');
      menuButton.setAttribute('aria-label', 'Open navigation');
      navigation.classList.remove('is-open');
    };

    menuButton.addEventListener('click', () => {
      const isOpen = menuButton.getAttribute('aria-expanded') === 'true';
      menuButton.setAttribute('aria-expanded', String(!isOpen));
      menuButton.setAttribute('aria-label', isOpen ? 'Open navigation' : 'Close navigation');
      navigation.classList.toggle('is-open', !isOpen);
    });

    navigation.querySelectorAll('a').forEach((link) => link.addEventListener('click', closeMenu));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeMenu();
    });
    document.addEventListener('click', (event) => {
      if (!navigation.contains(event.target) && !menuButton.contains(event.target)) closeMenu();
    });
  }

  // Reveal content as it enters view; show everything if observers aren't supported.
  const revealItems = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries, currentObserver) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          currentObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -24px 0px' });
    revealItems.forEach((item) => observer.observe(item));
  } else {
    revealItems.forEach((item) => item.classList.add('is-visible'));
  }
  // FAQ: one answer open at a time, animated. Ported from Watermelon UI "Card Split Accordian" (MIT).
  const faqItems = Array.from(document.querySelectorAll('.faq-item'));
  if (faqItems.length) {
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mark = () => {
      const openIndex = faqItems.findIndex((item) => item.classList.contains('is-open'));
      faqItems.forEach((item, i) => {
        item.classList.toggle('is-before-open', openIndex > -1 && i === openIndex - 1);
        item.classList.toggle('is-after-open', openIndex > -1 && i === openIndex + 1);
      });
    };
    const close = (item) => {
      item.classList.remove('is-open');
      if (reduce) { item.open = false; return; }
      const body = item.querySelector('.faq-body');
      const done = () => { if (!item.classList.contains('is-open')) item.open = false; };
      body.addEventListener('transitionend', done, { once: true });
      setTimeout(done, 600);
    };
    faqItems.forEach((item) => {
      if (item.open) item.classList.add('is-open');
      item.querySelector('summary').addEventListener('click', (event) => {
        event.preventDefault();
        const opening = !item.classList.contains('is-open');
        faqItems.forEach((other) => { if (other !== item && other.classList.contains('is-open')) close(other); });
        if (opening) {
          item.open = true;
          requestAnimationFrame(() => requestAnimationFrame(() => { item.classList.add('is-open'); mark(); }));
        } else {
          close(item);
        }
        mark();
      });
    });
    mark();
  }
  // The live demo sleeps when nobody uses it. Wake it quietly once a visitor is on the page,
  // and again when they point at a demo link, so it is ready by the time they click.
  const demoLinks = document.querySelectorAll('a.demo-link');
  if (demoLinks.length && window.fetch) {
    const demoUrl = demoLinks[0].href;
    let lastPing = 0;
    const wakeDemo = () => {
      const now = Date.now();
      if (now - lastPing < 60000) return;
      lastPing = now;
      fetch(demoUrl, { mode: 'no-cors', cache: 'no-store' }).catch(() => {});
    };
    window.addEventListener('load', () => setTimeout(wakeDemo, 1500));
    demoLinks.forEach((link) => {
      link.addEventListener('pointerenter', wakeDemo);
      link.addEventListener('focus', wakeDemo);
      link.addEventListener('touchstart', wakeDemo, { passive: true });
    });
  }
}());
