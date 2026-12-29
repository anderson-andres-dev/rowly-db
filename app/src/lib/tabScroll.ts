// Una franja de pestañas que se desplaza por debajo de lo que queda fijo a
// sus lados (como la barra de las consolas): scroll nativo sin barra, un
// desvanecido (clases fade-start / fade-end) en el borde que tiene mas, la
// rueda vertical la mueve en horizontal desde cualquier punto de la fila, el
// boton de la rueda sostenido la arrastra y la pestaña elegida (.active) se
// pone a la vista (al elegirla, al cambiar la cantidad y al cambiar el
// ancho. La posicion se corrige en el siguiente fotograma, sin esperar una
// animacion que pueda quedar por detras del puntero al redimensionar.
export function tabScroll(node: HTMLElement, _changed: unknown) {
  function update() {
    // Sin desborde (p. ej. tras cerrar pestañas), vuelve al principio aunque
    // un desplazamiento quedara a medias.
    if (node.scrollWidth <= node.clientWidth) node.scrollLeft = 0;
    node.classList.toggle("fade-start", node.scrollLeft > 1);
    node.classList.toggle("fade-end", node.scrollLeft + node.clientWidth < node.scrollWidth - 1);
  }

  const strip = node.closest<HTMLElement>(".tab-strip") ?? node;
  const overflows = () => node.scrollWidth > node.clientWidth;
  // Un menu abierto desde la fila tiene su propio desplazamiento.
  const ofStrip = (event: Event) => overflows() && !(event.target as Element).closest(".ui-menu");

  // Cada paso de la rueda corre la meta; la fila la alcanza suavemente.
  let goal: number | null = null;
  let glide = 0;
  function stopGlide() {
    cancelAnimationFrame(glide);
    glide = 0;
    goal = null;
  }

  function slide() {
    const rest = goal! - node.scrollLeft;
    const before = node.scrollLeft;
    if (Math.abs(rest) <= 1) {
      node.scrollLeft = goal!;
      return stopGlide();
    }
    node.scrollLeft += Math.sign(rest) * Math.max(1, Math.abs(rest) * 0.25);
    if (node.scrollLeft === before) return stopGlide();
    glide = requestAnimationFrame(slide);
  }

  function onWheel(event: WheelEvent) {
    if (!ofStrip(event)) return;
    event.preventDefault();
    const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    const next = Math.min(node.scrollWidth - node.clientWidth, Math.max(0, (goal ?? node.scrollLeft) + delta));
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      node.scrollLeft = next;
      return;
    }
    goal = next;
    if (!glide) glide = requestAnimationFrame(slide);
  }

  // El boton de la rueda sostenido: la fila sigue al puntero.
  function onPointerDown(event: PointerEvent) {
    if (event.button !== 1 || !ofStrip(event)) return;
    event.preventDefault();
    stopGlide();
    const from = node.scrollLeft + event.clientX;
    strip.setPointerCapture(event.pointerId);
    const onMove = (move: PointerEvent) => (node.scrollLeft = from - move.clientX);
    const onEnd = () => {
      strip.removeEventListener("pointermove", onMove);
      strip.removeEventListener("pointerup", onEnd);
      strip.removeEventListener("pointercancel", onEnd);
    };
    strip.addEventListener("pointermove", onMove);
    strip.addEventListener("pointerup", onEnd);
    strip.addEventListener("pointercancel", onEnd);
  }

  let frame = 0;
  function reveal() {
    if (frame) return;
    stopGlide();
    frame = requestAnimationFrame(() => {
      frame = 0;
      // Solo la fila: scrollIntoView desplazaba tambien a los de arriba,
      // aunque recorten (un mosaico angosto quedaba corrido y dejaba una
      // franja vacia).
      const tab = node.querySelector<HTMLElement>(".active:not([data-tab-closing])");
      if (tab) {
        const box = node.getBoundingClientRect();
        const rect = tab.getBoundingClientRect();
        const style = getComputedStyle(node);
        // En un grupo muy angosto, el margen visual no puede ocupar mas que
        // una pequena parte de la fila: la pestaña elegida tiene prioridad.
        const maxPad = node.clientWidth / 4;
        const pad = Math.min(parseFloat(style.scrollPaddingInlineStart) || 0, maxPad);
        const padEnd = Math.min(parseFloat(style.scrollPaddingInlineEnd) || 0, maxPad);
        const previous = tab.previousElementSibling?.getBoundingClientRect();
        const previousSliver = previous && previous.left < box.left && previous.right > box.left && previous.right - box.left < Math.min(32, rect.width / 2);
        if (rect.left < box.left + pad || (previousSliver && rect.left > box.left + pad)) {
          node.scrollLeft += rect.left - box.left - pad;
        }
        else if (rect.right > box.right - padEnd) node.scrollLeft += rect.right - box.right + padEnd;
      }
      update();
    });
  }

  // Al cambiar de ancho, la elegida vuelve a quedar a la vista.
  const observer = new ResizeObserver(reveal);
  observer.observe(node);
  // Al quitar o agregar pestañas, se reacomoda al instante.
  const children = new MutationObserver(reveal);
  children.observe(node, { childList: true });
  node.addEventListener("scroll", update, { passive: true });
  // Una pestaña entra creciendo: al terminar se mide con su ancho real.
  node.addEventListener("introend", reveal, true);
  // No pasivo a proposito: preventDefault evita que la rueda desplace la
  // pagina.
  strip.addEventListener("wheel", onWheel, { passive: false });
  strip.addEventListener("pointerdown", onPointerDown);
  reveal();

  return {
    update: reveal,
    destroy() {
      cancelAnimationFrame(frame);
      observer.disconnect();
      children.disconnect();
      node.removeEventListener("scroll", update);
      node.removeEventListener("introend", reveal, true);
      strip.removeEventListener("wheel", onWheel);
      strip.removeEventListener("pointerdown", onPointerDown);
      stopGlide();
    },
  };
}
