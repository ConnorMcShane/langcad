// Lights.
import type { PartTable } from './shape';

export const LIGHTS: PartTable = {
  'led-5mm': {
    label: 'LED, 5 mm',
    group: 'Lights',
    words: 'light lamp indicator diode Kingbright',
    sits: 'behind',
    solids: [{ from: -1, to: 0, round: 5.9 }, { from: -0.1, to: 7.6, round: 5, dome: true }, { from: -11, to: -0.9, box: [0.5, 0.5], at: [-1.27, 0] }, { from: -11, to: -0.9, box: [0.5, 0.5], at: [1.27, 0] }],
    openings: [{ round: 5.2 }],
    panel: 5,
    note: 'its legs are 27 or longer and are drawn 10 long, as after cutting',
    source: 'https://www.pdp8online.com/mfm/board/datasheets/Kingbright_WP7113LSRD.pdf',
  },
};
