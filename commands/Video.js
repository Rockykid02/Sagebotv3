import yts from 'yt-search';
import axios from 'axios';

// API functions
async function getEliteProTechVideoByUrl(url) {
  const response = await axios.get(`https://eliteprotech.com/api/youtube?url=${encodeURIComponent(url)}`);
  if (!response.data || !response.data.download) throw new Error('EliteProTech API failed');
  return {
    title: response.data.title || 'Video',
    download: response.data.download,
    thumbnail: response.data.thumbnail
  };
}

async function getYupraVideoByUrl(url) {
  const response = await axios.get(`https://api.yupra.me/downloader/yt?url=${encodeURIComponent(url)}`);
  if (!response.data || !response.data.result) throw new Error('Yupra API failed');
  return {
    title: response.data.result.title || 'Video',
    download: response.data.result.download,
    thumbnail: response.data.result.thumbnail
  };
}

async function getOkatsuVideoByUrl(url) {
  const response = await axios.get(`https://okatsu-rolezapiiz.vercel.app/api/yt/download?url=${encodeURIComponent(url)}&quality=720`);
  if (!response.data || !response.data.url) throw new Error('Okatsu API failed');
  return {
    title: response.data.title || 'Video',
    download: response.data.url,
    thumbnail: response.data.thumbnail
  };
}

export const commands = [
  {
    name: 'video',
    aliases: ['ytv', 'ytmp4', 'ytvid', 'vd'],
    description: 'Download videos from YouTube.',
    category: 'Downloader',
    execute: async ({ sock, from, text, msg }) => {
      const jid = from;
      const query = text.trim();

      if (!query) {
        await sock.sendMessage(jid, {
          text: '🎬 *What video do you want to download?*\n\nExample: `.video Wishing Well Juice WRLD`'
        });
        return;
      }

      await sock.sendMessage(jid, { react: { text: '⌛', key: msg.key } });

      try {
        let videoUrl = '';
        let videoTitle = '';
        let videoThumbnail = '';

        // Check if it's a YouTube link or search query
        if (query.startsWith('http://') || query.startsWith('https://')) {
          videoUrl = query;
        } else {
          // Search YouTube
          const searchResult = await yts(query);
          if (!searchResult.videos || searchResult.videos.length === 0) {
            await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
            await sock.sendMessage(jid, {
              text: '❌ *No videos found!*'
            });
            return;
          }
          const video = searchResult.videos[0];
          videoUrl = video.url;
          videoTitle = video.title;
          videoThumbnail = video.thumbnail;
        }

        // Validate YouTube URL
        const ytId = (videoUrl.match(/(?:youtu\.be\/|v=)([a-zA-Z0-9_-]{11})/) || [])[1];
        if (!ytId) {
          await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
          await sock.sendMessage(jid, {
            text: '❌ *Invalid YouTube link!*'
          });
          return;
        }

        // Send thumbnail preview
        try {
          const thumb = videoThumbnail || `https://i.ytimg.com/vi/${ytId}/sddefault.jpg`;
          const captionTitle = videoTitle || query;
          await sock.sendMessage(jid, {
            image: { url: thumb },
            caption: `🎬 *${captionTitle}*\n⏳ Downloading...`
          });
        } catch (e) {
          console.log('Thumbnail error:', e.message);
        }

        // Try multiple APIs
        let videoData = null;
        const apis = [
          { name: 'EliteProTech', fn: getEliteProTechVideoByUrl },
          { name: 'Yupra', fn: getYupraVideoByUrl },
          { name: 'Okatsu', fn: getOkatsuVideoByUrl }
        ];

        for (const api of apis) {
          try {
            videoData = await api.fn(videoUrl);
            if (videoData && videoData.download) {
              console.log(`✅ Video download via ${api.name}`);
              break;
            }
          } catch (e) {
            console.log(`❌ ${api.name} API failed:`, e.message);
          }
        }

        if (!videoData || !videoData.download) {
          await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
          await sock.sendMessage(jid, {
            text: '❌ *All download APIs are currently down.*\nPlease try again later.'
          });
          return;
        }

        await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });

        // Send the video
        await sock.sendMessage(jid, {
          video: { url: videoData.download },
          mimetype: 'video/mp4',
          fileName: `${(videoData.title || 'video').replace(/[^\w\s-]/g, '')}.mp4`,
          caption: `🎬 *${videoData.title || videoTitle || 'Video'}*\n\n_✨ Downloaded by Sage-Bot v3_`
        });

      } catch (error) {
        console.error('Video error:', error);
        await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
        await sock.sendMessage(jid, {
          text: `❌ *Download failed:*\n${error.message || 'Unknown error'}`
        });
      }
    }
  }
];
