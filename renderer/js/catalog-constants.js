'use strict';

// Constantes editoriais e helpers de humor/gêneros do Catálogo (extraído de catalog.js)
const GENRE_PT = {
  Action: 'Ação',
  Adventure: 'Aventura',
  Animation: 'Animação',
  Comedy: 'Comédia',
  Crime: 'Crime',
  Documentary: 'Documentário',
  Drama: 'Drama',
  Family: 'Família',
  Fantasy: 'Fantasia',
  History: 'História',
  Horror: 'Terror',
  Music: 'Música',
  Musical: 'Musical',
  Mystery: 'Mistério',
  Romance: 'Romance',
  'Sci-Fi': 'Ficção Científica',
  'Science Fiction': 'Ficção Científica',
  Thriller: 'Suspense',
  War: 'Guerra',
  Western: 'Western',
  Biography: 'Biografia',
  Sport: 'Desporto'
};

const ptG = (g) => GENRE_PT[g] || g;

const MOODS = [
  { id: 'rir', emoji: '😂', label: 'Rir', genres: ['Comedy'] },
  { id: 'tensao', emoji: '😱', label: 'Tensão', genres: ['Thriller', 'Horror'] },
  { id: 'pensar', emoji: '🧠', label: 'Pensar', genres: ['Mystery', 'Sci-Fi'] },
  { id: 'romance', emoji: '💞', label: 'Romance', genres: ['Romance'] },
  { id: 'aventura', emoji: '🚀', label: 'Aventura', genres: ['Adventure', 'Action'] },
  { id: 'familia', emoji: '👨‍👩‍👧', label: 'Família', genres: ['Family', 'Animation'] }
];

const TASTE_GENRES = [
  'Action', 'Comedy', 'Drama', 'Thriller', 'Sci-Fi', 'Romance',
  'Horror', 'Animation', 'Crime', 'Fantasy', 'Documentary', 'Adventure'
];

function lsGet(k, d) {
  try {
    const v = localStorage.getItem(k);
    return v ? JSON.parse(v) : d;
  } catch (e) {
    return d;
  }
}

function lsSet(k, v) {
  try {
    localStorage.setItem(k, JSON.stringify(v));
  } catch (e) {}
}

function greetingText() {
  const h = new Date().getHours();
  return h < 6 ? 'Boa madrugada' : h < 12 ? 'Bom dia' : h < 20 ? 'Boa tarde' : 'Boa noite';
}

function defaultMood() {
  const d = new Date(), h = d.getHours(), wk = d.getDay() === 0 || d.getDay() === 6;
  if (h >= 22 || h < 5) return 'rir';
  if (wk && h >= 9 && h < 18) return 'familia';
  if (wk) return 'aventura';
  return h >= 18 ? 'tensao' : 'pensar';
}
