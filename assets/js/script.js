const pageLoaded = () => {
  const menuToggle = document.querySelector('.icon-menu');
  if (menuToggle) {
    const root = document.documentElement;
    const mobile = window.matchMedia('(max-width: 47.9988em)');
    const menu = menuToggle.closest('.header').querySelector('.header__menu');

    const setMenuOpen = (open) => {
      root.classList.toggle('open-menu', open);
      menuToggle.setAttribute('aria-expanded', String(open));
    };

    menuToggle.addEventListener('click', () => setMenuOpen(!root.classList.contains('open-menu')));
    menu?.addEventListener('click', (event) => {
      if (event.target.closest('a')) setMenuOpen(false);
    });
    mobile.addEventListener('change', () => setMenuOpen(false));
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && root.classList.contains('open-menu')) {
        setMenuOpen(false);
        menuToggle.focus();
      }
    });
  }
  const documentAction = (e) => {
    const elementTarget = e.target;

    if (elementTarget.closest('.studies__list li')) {
      const studiesOption = document.querySelector('.studies__option');
      const currentElement = elementTarget.closest('.studies__list li');
      if (studiesOption && studiesOption.textContent !== currentElement.textContent) {
        studiesOption.textContent = currentElement.textContent;
      }
      console.log;
      e.preventDefault();
    }
  };
  document.addEventListener('click', documentAction);
};
window.addEventListener('DOMContentLoaded', pageLoaded);
