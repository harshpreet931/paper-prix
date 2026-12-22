// Invented names for drawn circuits, chosen by seed so a shared link shows the same one. All fit in 24 characters.
const A = ['Paper', 'Graphite', 'Kestrel', 'Heron', 'Lantern', 'Copper', 'Juniper', 'Marrow', 'Thistle', 'Quarry', 'Plover', 'Bramble', 'Cobble', 'Tinder', 'Foxglove', 'Ember', 'Larch', 'Pewter', 'Curlew', 'Sorrel', 'Harrow', 'Osprey', 'Tallow', 'Wicker', 'Drift', 'Cinder', 'Sable', 'Marl', 'Rook', 'Bracken', 'Fennel', 'Slate'];
const B = ['Ring', 'Loop', 'Park', 'Hill', 'Bend', 'Common', 'Fields', 'Point', 'Ridge', 'Moor', 'Hollow', 'Down', 'Reach', 'Bank', 'Green', 'Heath'];
export const nameFor = (seed: number) => { const h = Math.imul(seed + 1, 0x9e3779b1) >>> 0; return `${A[h >>> 27]} ${B[(h >>> 20) & 15]}`; };
