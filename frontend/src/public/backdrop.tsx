import dusk from './img/dusk.webp';
import duskSmall from './img/dusk-960.webp';
import gol from './img/gol.webp';
import golSmall from './img/gol-960.webp';
import meadow from './img/meadow.webp';
import meadowSmall from './img/meadow-960.webp';

const views = { dusk: [dusk, duskSmall], gol: [gol, golSmall], meadow: [meadow, meadowSmall] } as const;

/** Картина во весь раздел. Не фон в CSS: так браузер качает её, только когда читатель до неё дошёл. */
export function Backdrop({ view }: { view: keyof typeof views }) {
  const [big, small] = views[view];
  return (
    <picture>
      <source media="(max-width: 700px)" srcSet={small} />
      <img className={`backdrop backdrop-${view}`} src={big} alt="" loading="lazy" decoding="async" />
    </picture>
  );
}
