import { it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LocationAccess } from './LocationAccess';
it('requests nothing on render and keeps denied/unconnected users on a non-GPS game/Press path', () => {
  const html = renderToStaticMarkup(
    <LocationAccess client={null} onPrivacy={() => {}} />,
  );
  for (const label of [
    'Explore location access',
    'ordinary step-based Printing Press jobs',
    'do not need GPS',
    'separate server consent',
    'one fresh fix',
    'not trusted server reward proof',
    'missing mock flag remains unknown',
    'aria-disabled="true"',
  ])
    expect(html).toContain(label);
});
