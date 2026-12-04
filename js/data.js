(function (root) {
  'use strict';
  var themes = {
    animals: { name: 'Animals', color: '#e8a33d' },
    nature: { name: 'Nature', color: '#4fa3e0' },
    science: { name: 'Science', color: '#a66fd6' },
    learned: { name: 'Learned', color: '#4ecb9a' }
  };
  function N(label, theme, x, y) { return { label: label, theme: theme, x: x, y: y }; }
  function E(from, to, rel) { return { from: from, to: to, rel: rel }; }

  var graph = {
    nodes: {
      monkey: N('Monkey', 'animals', 0.08, 0.20),
      banana: N('Banana', 'animals', 0.10, 0.55),
      fruit: N('Fruit', 'animals', 0.24, 0.40),
      jungle: N('Jungle', 'animals', 0.24, 0.80),
      tree: N('Tree', 'animals', 0.38, 0.62),
      rain: N('Rain', 'nature', 0.40, 0.15),
      cloud: N('Cloud', 'nature', 0.55, 0.08),
      water: N('Water', 'nature', 0.55, 0.38),
      wet: N('Wet', 'nature', 0.70, 0.22),
      plant: N('Plant', 'nature', 0.58, 0.68),
      sun: N('Sun', 'nature', 0.80, 0.50),
      light: N('Light', 'science', 0.90, 0.30),
      photosynthesis: N('Photosynthesis', 'science', 0.76, 0.80),
      oxygen: N('Oxygen', 'science', 0.92, 0.88),
      energy: N('Energy', 'science', 0.40, 0.92)
    },
    edges: [
      E('rain', 'water', 'causes'), E('rain', 'cloud', 'is-a'), E('cloud', 'rain', 'makes'),
      E('water', 'wet', 'makes'), E('cloud', 'water', 'has'), E('water', 'plant', 'gives'),
      E('monkey', 'banana', 'eats'), E('monkey', 'jungle', 'lives-in'), E('banana', 'fruit', 'is-a'),
      E('banana', 'energy', 'gives'), E('fruit', 'energy', 'gives'), E('fruit', 'tree', 'part-of'),
      E('jungle', 'tree', 'has'), E('tree', 'plant', 'is-a'), E('plant', 'photosynthesis', 'makes'),
      E('plant', 'fruit', 'makes'), E('fruit', 'banana', 'is-a'),
      E('photosynthesis', 'oxygen', 'makes'), E('sun', 'light', 'gives'), E('light', 'photosynthesis', 'needs'),
      E('sun', 'wet', 'related'), E('light', 'energy', 'gives'), E('plant', 'sun', 'needs'),
      E('wet', 'water', 'related')
    ]
  };

  var levels = [
    { id: 1, title: 'After the Rain', start: 'rain', goal: 'wet', knowledge: 4,
      tokens: { water: 1 },
      baseSentence: 'Rain makes the ground ___.',
      hint: 'Rain falls as water. What does water do?',
      explain: 'Two hops inside the Nature graph: rain causes water, and water makes things wet.' },
    { id: 2, title: 'Monkey Lunch', start: 'monkey', goal: 'energy', knowledge: 4,
      tokens: { banana: 1 },
      baseSentence: 'A monkey is full of ___.',
      hint: 'What does a monkey eat? What does it give?',
      explain: 'The Animals graph links monkey to banana, and banana gives energy.' },
    { id: 3, title: 'Jungle Air', start: 'monkey', goal: 'oxygen', knowledge: 6,
      tokens: { jungle: 1, tree: 1 },
      baseSentence: 'The jungle has air because ___.',
      hint: 'Trees are plants. What do plants make?',
      explain: 'The path crosses from Animals (monkey, jungle, tree) into Nature (plant) and then Science (photosynthesis, oxygen).' },
    { id: 4, title: 'Sunlight to Air', start: 'sun', goal: 'oxygen', knowledge: 4,
      tokens: { light: 1 },
      baseSentence: 'The sun is related to oxygen somehow.',
      hint: 'Light is needed by a process in plants.',
      explain: 'Nature (sun) leads into Science (light, photosynthesis, oxygen), turning a vague link into a causal chain.' },
    { id: 5, title: 'From Cloud to Banana', start: 'rain', goal: 'banana', knowledge: 6,
      tokens: { water: 1, plant: 1 },
      baseSentence: 'Rain is somehow connected to bananas.',
      hint: 'Water feeds plants, and plants make fruit.',
      explain: 'Rain (Nature) feeds plants, which make fruit, which is a banana (Animals). Three graphs form one chain of reasoning.' }
  ];

  var data = { themes: themes, graph: graph, levels: levels };
  if (typeof module !== 'undefined' && module.exports) module.exports = data;
  root.KGDATA = data;
})(typeof window !== 'undefined' ? window : globalThis);
