(() => {
  const rating = document.querySelector('[data-hero-rating]');
  if (!rating) return;

  const itemFor = (element) => element.closest('.hero-rating__item');
  let openItem = null;

  const dismiss = (item) => {
    item.setAttribute('data-tooltip-dismissed', '');
    item.removeAttribute('data-tooltip-open');
    if (item === openItem) openItem = null;
  };

  rating.addEventListener('pointerover', (event) => {
    const item = itemFor(event.target);
    if (item && !item.contains(event.relatedTarget)) item.removeAttribute('data-tooltip-dismissed');
  });

  rating.addEventListener('focusin', (event) => {
    const item = itemFor(event.target);
    if (openItem && openItem !== item) dismiss(openItem);
    item?.removeAttribute('data-tooltip-dismissed');
  });

  document.addEventListener('click', (event) => {
    const trigger = event.target.closest('[data-hero-rating-trigger]');
    if (!trigger) {
      if (openItem && !openItem.contains(event.target)) dismiss(openItem);
      return;
    }
    const item = itemFor(trigger);
    if (openItem === item) {
      dismiss(item);
      return;
    }
    if (openItem) dismiss(openItem);
    item.removeAttribute('data-tooltip-dismissed');
    item.setAttribute('data-tooltip-open', '');
    openItem = item;
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    for (const item of rating.querySelectorAll('.hero-rating__item:is(:hover, :focus-within, [data-tooltip-open])')) {
      dismiss(item);
    }
  });
})();
