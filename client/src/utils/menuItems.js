export const TOGGLEABLE_MENU_ITEMS = [
  { path: '/tracker', label: 'Tracker', group: 'Media Hub' },
  { path: '/discover', label: 'Discover', group: 'Media Hub' },
  { path: '/movies', label: 'Movies', group: 'Media Hub' },
  { path: '/shows', label: 'Shows', group: 'Media Hub' },
  { path: '/music', label: 'Music', group: 'Media Hub' },
  { path: '/books', label: 'Books', group: 'Media Hub' },
  { path: '/calendar', label: 'Calendar', group: 'Media Hub' },
  { path: '/stats', label: 'Statistics', group: 'Media Hub' },
  { path: '/downloads', label: 'Downloads', group: 'Operations' },
  { path: '/requests', label: 'Requests', group: 'Operations' },
  { path: '/tasks', label: 'Tasks', group: 'Operations' },
  { path: '/watcher', label: 'Watchers', group: 'Operations' },
];

export const LIBRARY_MENU_ITEMS = TOGGLEABLE_MENU_ITEMS.filter((item) =>
  ['/movies', '/shows', '/music', '/books'].includes(item.path)
);
