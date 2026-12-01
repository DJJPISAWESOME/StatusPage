export const STATIONS = [
  {
    id: 'river',
    name: '92.5 The River',
    frequency: '92.5',
    stream: 'https://stream.aiir.com/zldowpltglhtv',
    metadataStream: 'https://nebcoradio.com:8443/WXRV',
    fallbacks: [{ url: 'https://nebcoradio.com:8443/WXRV', verified: true }],
    site: 'https://theriverboston.com/listen/'
  },
  {
    id: 'wror',
    name: '105.7 WROR',
    frequency: '105.7',
    stream: 'https://playerservices.streamtheworld.com/api/livestream-redirect/WRORFM.mp3',
    site: 'https://wror.com/'
  },
  // Cape Cod's X came back with live audio in late November 2026 (its stream was silent for a time
  // during the Salt Air Broadcasting purchase). Ocean 104.7 still plays only in its own web player.
  {
    id: 'x1023',
    name: "Cape Cod's X",
    frequency: '102.3',
    stream: 'https://stream.x1023.fm/HD1',
    songFirst: true,
    site: 'https://www.x1023.fm/'
  },
  {
    id: 'hjy',
    name: '94HJY',
    frequency: '94.1',
    stream: 'https://stream.revma.ihrhls.com/zc2049',
    site: 'https://94hjy.iheart.com/'
  }
];
