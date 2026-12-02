// Question banks served by pirateIB's asset host (CORS: *).
// Sizes are the uncompressed JSON sizes, shown so people know what they're about to download.
export const ASSET_BASE = 'https://pestle-assets.pirateib.sh/';

export const BANKS = [
  { id: 'bioqb25', file: 'Biology 2025 QB merged.json', subject: 'Biology', label: '2025 syllabus', mb: 11.6 },
  { id: 'bioqb25-split', file: 'Biology 2025 QB split.json', subject: 'Biology', label: '2025 syllabus, split by part', mb: 29.2 },
  { id: 'bioqb', file: 'Biology QB.json', subject: 'Biology', label: 'Old syllabus', mb: 102.5 },
  { id: 'bmqb', file: 'Business Management QB.json', subject: 'Business Management', label: '', mb: 10.3 },
  { id: 'chemqb25', file: 'Chemistry 2025 QB merged.json', subject: 'Chemistry', label: '2025 syllabus', mb: 4.7 },
  { id: 'chemqb25-split', file: 'Chemistry 2025 QB split.json', subject: 'Chemistry', label: '2025 syllabus, split by part', mb: 12.3 },
  { id: 'chemqb', file: 'Chemistry QB.json', subject: 'Chemistry', label: 'Old syllabus', mb: 36.9 },
  { id: 'compsciqb', file: 'Computer Science QB.json', subject: 'Computer Science', label: '', mb: 6.9 },
  { id: 'destechqb', file: 'Design Technology QB.json', subject: 'Design Technology', label: '', mb: 27.2 },
  { id: 'digsocqb', file: 'Digital Society QB.json', subject: 'Digital Society', label: '', mb: 10.4 },
  { id: 'econqb', file: 'Economics QB.json', subject: 'Economics', label: '', mb: 42.2 },
  { id: 'essqb', file: 'ESS QB.json', subject: 'ESS', label: '', mb: 29.9 },
  { id: 'geoqb', file: 'Geography QB.json', subject: 'Geography', label: '', mb: 48.2 },
  { id: 'histqb', file: 'History QB.json', subject: 'History', label: '', mb: 58.3 },
  { id: 'mathaaqb', file: 'Math AA QB.json', subject: 'Math AA', label: '', mb: 18.8 },
  { id: 'mathaiqb', file: 'Math AI QB.json', subject: 'Math AI', label: '', mb: 22.9 },
  { id: 'phyqb25', file: 'Physics 2025 QB merged.json', subject: 'Physics', label: '2025 syllabus', mb: 4.6 },
  { id: 'phyqb25-split', file: 'Physics 2025 QB split.json', subject: 'Physics', label: '2025 syllabus, split by part', mb: 11.1 },
  { id: 'phyqb', file: 'Physics QB.json', subject: 'Physics', label: 'Old syllabus', mb: 23.8 },
  { id: 'psychqb', file: 'Psychology QB.json', subject: 'Psychology', label: '', mb: 0.9 },
  { id: 'sehsqb', file: 'SEHS QB.json', subject: 'SEHS', label: '', mb: 8.9 },
];

export const bankById = (id) => BANKS.find((b) => b.id === id);
export const bankUrl = (b) => ASSET_BASE + encodeURIComponent(b.file);
