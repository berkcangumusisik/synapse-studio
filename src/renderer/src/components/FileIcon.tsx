import { themeIcons } from 'seti-icons';

// VS Code's default "Seti" file icons with Seti's own colours. The SVG markup comes from the bundled
// seti-icons package (MIT), never from a file or the network.
const icon = themeIcons({
  blue: '#519aba',
  grey: '#4d5a5e',
  'grey-light': '#6d8086',
  green: '#8dc149',
  orange: '#e37933',
  pink: '#f55385',
  purple: '#a074c4',
  red: '#cc3e44',
  white: '#d4d7d6',
  yellow: '#cbcb41',
  ignore: '#41535b',
});

const cache = new Map<string, { svg: string; color: string }>();

export function FileIcon({ name, size = 16 }: { name: string; size?: number }) {
  let found = cache.get(name);
  if (!found) {
    found = icon(name);
    cache.set(name, found);
  }
  return <span className="file-icon" aria-hidden="true" style={{ color: found.color, width: size, height: size }} dangerouslySetInnerHTML={{ __html: found.svg }} />;
}
