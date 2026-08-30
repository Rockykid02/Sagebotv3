import axios from 'axios';
import { downloadMediaMessage } from '@whiskeysockets/baileys';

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

      await sock.sendMessage(jid, {
        text: `🔍 *Searching for "${query}"...*`
      });

      try {
        // Use your YouTube API — replace with your own if needed
        const response = await axios.get(`https://api.ryzendesu.vip/api/search/ytplay?query=${encodeURIComponent(query)}`);
        const data = response.data;

        if (!data.url) {
          await sock.sendMessage(jid, {
            text: '❌ *No video found.*\nPlease try a different name or link.'
          });
          return;
        }

        const title = data.title || 'Unknown Title';
        const channel = data.channel || 'Unknown Channel';
        const videoUrl = data.url;

        // Download the video as a buffer
        const videoBuffer = await axios.get(videoUrl, { responseType: 'arraybuffer' });

        // Send as video
        await sock.sendMessage(jid, {
          video: videoBuffer.data,
          mimetype: 'video/mp4',
          fileName: `${title}.mp4`,
          caption: `🎬 *${title}*\n👤 *Channel:* ${channel}\n\n_✨ Downloaded by Sage-Bot v3_`
        });

      } catch (error) {
        console.error('Video error:', error);
        await sock.sendMessage(jid, {
          text: '❌ *Error fetching video.*\nPlease try again later.'
        });
      }
    }
  }
];
