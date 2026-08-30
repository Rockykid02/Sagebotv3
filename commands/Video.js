import yts from 'yt-search';
import axios from 'axios';

export const commands = [
  {
    name: 'video',
    aliases: ['ytv', 'ytvideo', 'vd'],
    description: 'Download YouTube videos directly.',
    category: 'Downloader',
    execute: async ({ sock, from, text, msg }) => {
      const jid = from;
      const query = text.trim();

      if (!query) {
        await sock.sendMessage(jid, {
          text: '🎬 *Please provide a YouTube video name or link.*\n\nExample: `.video Wishing Well Juice WRLD`'
        });
        return;
      }

      // React with loading
      await sock.sendMessage(jid, { react: { text: '⌛', key: msg.key } });

      try {
        // 🔍 Step 1: Search YouTube
        const searchResult = await yts(`${query} official`);
        const video = searchResult.videos[0];

        if (!video) {
          await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
          await sock.sendMessage(jid, {
            text: `❌ *No video found for "${query}".*\nPlease try a different name.`
          });
          return;
        }

        const videoUrl = video.url;
        const title = video.title;
        const thumbnail = video.thumbnail;

        await sock.sendMessage(jid, {
          text: `🔍 *Found:* ${title}\n⏳ Fetching download link...`
        });

        // 📥 Step 2: Get download link from API
        const encodedUrl = encodeURIComponent(videoUrl);
        const apiUrl = `https://api.ootaizumi.web.id/downloader/youtube?url=${encodedUrl}&format=720`;
        
        const response = await axios.get(apiUrl, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
            "Accept": "application/json"
          }
        });

        const data = response.data;

        if (!data.status || !data.result || !data.result.download) {
          throw new Error('API returned no valid video data.');
        }

        const videoTitle = data.result.title || title;
        const downloadUrl = data.result.download;
        const thumbnailUrl = data.result.thumbnail || thumbnail;

        // ✅ React with success
        await sock.sendMessage(jid, { react: { text: '✅', key: msg.key } });

        // 🎬 Step 3: Send the video
        await sock.sendMessage(jid, {
          video: { url: downloadUrl },
          mimetype: 'video/mp4',
          fileName: `${videoTitle}.mp4`,
          caption: `🎬 *${videoTitle}*\n\n_✨ Downloaded by Sage-Bot v3_`
        });

      } catch (error) {
        console.error('Video error:', error);
        await sock.sendMessage(jid, { react: { text: '❌', key: msg.key } });
        await sock.sendMessage(jid, {
          text: `❌ *Error downloading video.*\n\n${error.message}\n\nPlease try again later.`
        });
      }
    }
  }
];
