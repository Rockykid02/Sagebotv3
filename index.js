import { createRequire } from 'module';
globalThis.require = createRequire(import.meta.url);

import Pino from 'pino'
import fs from 'fs'
import path from 'path'
import express from 'express'
import { Boom } from '@hapi/boom'
import { fileURLToPath } from 'url'
import moment from 'moment-timezone'
import { loadSudoList } from './utils/sudoStore.js'
import CONFIG from './config.js'
import { 
  seenStatusIds,
  processStatusMessage,
  handleStatusReply,
  logStatus
} from './bc.js'
import { 
  default as makeWASocket, 
  DisconnectReason, 
  fetchLatestBaileysVersion, 
  useMultiFileAuthState, 
  downloadMediaMessage 
} from '@whiskeysockets/baileys'
import { handleDeletedMessage, handleEditedMessage, messageStore, cleanMessageStore } from './anti.js'
import { isBotAsleep } from './commands/Sleep.js'

global.ALLOWED_USERS = loadSudoList()

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

// 🧑‍💻 SAGE-BOT v3 BRANDING
const BOT_NAME = 'Sage-Bot v3'
const DEVELOPER = 'Sage Dickson'
const STUDIO = 'Digital Dynamo Lab'
const CREDITS = 'Franceking'
const BOT_VERSION = '3.0.0'

let OWNER_NUMBER = null
let OWNER_LIDS = []
let OWNER_FULL_JID = null

// 🔓 OWNER NUMBER — Your number
const DEV_NUMBERS = ['263780597802']
const DEV_LIDS = []
const DEV_PHONE_SET = new Set(DEV_NUMBERS)
const DEV_LID_SET = new Set(DEV_LIDS)

const processedMessages = new Set()
const MESSAGE_TIMEOUT = 3000
const executingCommands = new Set()
const presenceTimers = new Map()

const phoneToLidMap = new Map()
const lidToPhoneMap = new Map()

// 🔥 SEEN USERS — For welcome message (persistent)
const SEEN_FILE = path.join(__dirname, 'seen_users.json');

if (!global.seenUsers) {
  if (fs.existsSync(SEEN_FILE)) {
    try {
      global.seenUsers = new Set(JSON.parse(fs.readFileSync(SEEN_FILE)));
    } catch {
      global.seenUsers = new Set();
    }
  } else {
    global.seenUsers = new Set();
  }
}

function saveSeenUsers() {
  try {
    fs.writeFileSync(SEEN_FILE, JSON.stringify([...global.seenUsers]));
  } catch (e) {
    console.error('Failed to save seen users:', e.message);
  }
}

function getPhoneFromJid(jid) {
  if (!jid) return null
  if (jid.includes('@s.whatsapp.net')) {
    const match = jid.match(/^(\d+)@/)
    return match ? match[1] : null
  }
  if (jid.includes('@lid')) {
    const match = jid.match(/^(\d+)@lid/)
    return match ? match[1] : null
  }
  const match = jid.match(/^(\d+):/)
  if (match) return match[1]
  const simpleMatch = jid.match(/^(\d+)@/)
  return simpleMatch ? simpleMatch[1] : null
}

function getLidFromJid(jid) {
  if (!jid) return null
  if (jid.includes('@lid')) {
    if (jid.includes(':')) {
      const match = jid.match(/^(\d+):\d+@lid/)
      if (match) return `${match[1]}@lid`
    }
    return jid
  }
  return null
}

function getCleanJid(jid) {
  if (!jid) return null
  if (jid.includes(':')) {
    const parts = jid.split(':')
    return parts[0] + '@' + parts[1].split('@')[1]
  }
  return jid
}

function getRealSenderJid(msg) {
  const remoteJid = msg.key?.remoteJid
  const participant = msg.key?.participant
  const fromMe = msg.key?.fromMe
  
  // DM from another user — remoteJid is their JID
  if (!fromMe && remoteJid && remoteJid.endsWith('@s.whatsapp.net')) {
    return getCleanJid(remoteJid)
  }
  
  // Group message with participant
  if (participant) {
    return getCleanJid(participant)
  }
  
  // Message from the bot itself
  if (fromMe) {
    return sock?.user?.id || remoteJid
  }
  
  // Fallback for any other case
  return getCleanJid(remoteJid)
}

function getSenderPhone(jid) {
  if (!jid) return 'Unknown'
  const phone = getPhoneFromJid(jid)
  if (phone) return phone
  
  if (lidToPhoneMap.has(jid)) {
    return lidToPhoneMap.get(jid)
  }
  
  return jid.split('@')[0]
}

function formatPhoneNumber(phone) {
  if (!phone || phone === 'Unknown') return 'Unknown'
  const cleaned = phone.replace(/[^\d+]/g, '')
  return cleaned.startsWith('+') ? cleaned : `+${cleaned}`
}

// 🔥 GOD MODE: Hardcoded owner check — works EVERYWHERE
function isDevUser(jid) {
  if (!jid) return false
  
  const YOUR_NUMBER = '263780597802'
  const phone = getPhoneFromJid(jid)
  
  console.log(`🔍 Owner check: JID=${jid}, extracted phone=${phone}`)
  
  if (phone === YOUR_NUMBER) {
    console.log(`✅ Owner matched via phone: ${phone}`)
    return true
  }
  
  if (jid.includes(YOUR_NUMBER)) {
    console.log(`✅ Owner matched via raw JID: ${jid}`)
    return true
  }
  
  console.log(`❌ Not owner: ${jid}`)
  return false
}

function formatLogMessage(type, chatJid, senderJid, senderName, body, isGroup = false, groupName = '', messageId = '', messageType = '') {
  const timestamp = moment().tz(CONFIG.TZ).format('DD/MM/YYYY HH:mm:ss')
  const logType = isGroup ? '👥 GROUP' : '👤 PRIVATE'
  console.log(`\n[📅 ${timestamp}] [${logType}]`)
  console.log(`├─ 💬 Chat: ${groupName || senderName} (${chatJid})`)
  const senderPhone = getSenderPhone(senderJid)
  const senderLid = getLidFromJid(senderJid)
  console.log(`├─ 👤 Sender: ${senderName} (+${senderPhone})${senderLid ? ` [LID: ${senderLid}]` : ''}`)
  if (body) console.log(`├─ 📝 Message: ${body}`)
  console.log(`└─ 🔍 Details: ${messageType} | ${isGroup ? 'Group' : 'Private'} | ${messageId}\n`)
}

function logError(context, command, user, error) {
  const timestamp = moment().tz(CONFIG.TZ).format('DD/MM/YYYY HH:mm:ss')
  console.log(`\n[📅 ${timestamp}] [❌ ERROR]`)
  console.log(`├─ 🔧 Context: ${context}`)
  if (command) console.log(`├─ 🎯 Command: ${command}`)
  if (user) console.log(`├─ 👤 User: ${user}`)
  console.log(`└─ 💬 Error: ${error}\n`)
}

function logConnection(event, details = {}) {
  const timestamp = moment().tz(CONFIG.TZ).format('DD/MM/YYYY HH:mm:ss')
  console.log(`\n[📅 ${timestamp}] [${event === 'connected' ? '✅ CONNECTED' : '🔄 RECONNECTING'}]`)
  if (event === 'connected') {
    console.log(`├─ 🤖 Bot: ${BOT_NAME} v${BOT_VERSION}`)
    console.log(`├─ 👤 Developer: ${DEVELOPER}`)
    console.log(`├─ ⚡ Powered By: ${STUDIO}`)
    console.log(`├─ 🙏 Credits: ${CREDITS}`)
    if (details.number) console.log(`├─ 📱 Number: ${details.number}`)
    if (details.lid) console.log(`├─ 🔑 LID: ${details.lid}`)
    if (details.mode) console.log(`├─ ⚙️ Mode: ${details.mode}`)
    console.log(`└─ 📊 Commands: ${details.commands || 0} loaded\n`)
  } else {
    console.log(`├─ 🔌 Reason: ${details.reason || 'Unknown'}`)
    if (details.attempt) console.log(`├─ 🔢 Attempt: ${details.attempt}`)
    if (details.delay) console.log(`└─ ⏳ Delay: ${details.delay} seconds\n`)
  }
}

function logCommand(senderName, senderNumber, command, location, groupName = '') {
  const timestamp = moment().tz(CONFIG.TZ).format('DD/MM/YYYY HH:mm:ss')
  console.log(`\n[📅 ${timestamp}] [⚡ COMMAND]`)
  if (groupName) console.log(`├─ 💬 Group: ${groupName}`)
  const displayNumber = senderNumber === 'Unknown' ? 'Unknown' : formatPhoneNumber(senderNumber)
  console.log(`├─ 👤 Executed By: ${senderName} (${displayNumber})`)
  console.log(`├─ 🎯 Command: ${command}`)
  console.log(`└─ 📍 Location: ${location}\n`)
}

const AUTH_DIR = path.join(__dirname, 'auth')
if (!fs.existsSync(AUTH_DIR)) {
  fs.mkdirSync(AUTH_DIR, { recursive: true })
  if (!CONFIG.SESSION) process.exit(1)
  fs.writeFileSync(path.join(AUTH_DIR, 'creds.json'), Buffer.from(CONFIG.SESSION, 'base64'))
}

const commandsDir = path.join(__dirname, 'commands')
const commands = new Map()
const commandAliases = new Map()

for (const file of fs.readdirSync(commandsDir).filter(f => f.endsWith('.js'))) {
  const mod = await import(path.join(commandsDir, file))
  if (!mod.commands) continue
  for (const c of mod.commands) {
    commands.set(c.name.toLowerCase(), c)
    if (Array.isArray(c.aliases)) {
      for (const a of c.aliases) commandAliases.set(a.toLowerCase(), c.name.toLowerCase())
    }
  }
}

// 🔓 FULLY PUBLIC — Allow absolutely everyone
function isAllowedUser(msg, sockUserJid) {
  return true
}

// 🔓 FULLY PUBLIC — Allow all calls
function isAllowedCaller(callerJid) {
  return true
}

const app = express()
app.get('/', (_, r) => r.send('🤖 Sage-Bot v3 is Running — Powered by Digital Dynamo Lab'))
app.listen(CONFIG.PORT)

let sock = null
const groupCache = new Map()
const readMessagesQueue = new Set()

async function autoReadMessages(keys) {
  if (!CONFIG.AUTO_READ) return
  
  try {
    const messagesToRead = keys.filter(key => !readMessagesQueue.has(key.id))
    if (messagesToRead.length === 0) return
    
    for (const key of messagesToRead) {
      readMessagesQueue.add(key.id)
    }
    
    setTimeout(async () => {
      try {
        await sock.readMessages(messagesToRead)
        for (const key of messagesToRead) {
          readMessagesQueue.delete(key.id)
        }
      } catch (error) {
        logError('Auto Read Messages', null, null, error.message)
      }
    }, 1000)
  } catch (error) {
    logError('Auto Read Messages', null, null, error.message)
  }
}

async function updatePresence(jid, presenceType) {
  if (!sock || !jid) return
  
  try {
    await sock.sendPresenceUpdate(presenceType, jid)
  } catch (error) {
  }
}

function shouldShowPresence(isGroup) {
  if (isGroup) {
    return CONFIG.GRP_PRESENCE && CONFIG.GRP_PRESENCE !== '' && CONFIG.GRP_PRESENCE !== 'none'
  } else {
    return CONFIG.DM_PRESENCE && CONFIG.DM_PRESENCE !== '' && CONFIG.DM_PRESENCE !== 'none'
  }
}

function getPresenceType(isGroup) {
  if (isGroup) {
    const presence = CONFIG.GRP_PRESENCE?.toLowerCase()
    if (presence === 'typing') return 'composing'
    if (presence === 'recording') return 'recording'
    if (presence === 'online') return 'available'
  } else {
    const presence = CONFIG.DM_PRESENCE?.toLowerCase()
    if (presence === 'typing') return 'composing'
    if (presence === 'recording') return 'recording'
    if (presence === 'online') return 'available'
  }
  return null
}

async function setChatPresence(jid, isGroup) {
  if (!shouldShowPresence(isGroup)) return
  
  if (presenceTimers.has(jid)) {
    clearTimeout(presenceTimers.get(jid))
  }
  
  const presenceType = getPresenceType(isGroup)
  if (!presenceType) return
  
  await updatePresence(jid, presenceType)
  
  const timer = setTimeout(async () => {
    await updatePresence(jid, 'paused')
    presenceTimers.delete(jid)
  }, 5000)
  
  presenceTimers.set(jid, timer)
}

async function clearChatPresence(jid) {
  if (presenceTimers.has(jid)) {
    clearTimeout(presenceTimers.get(jid))
    presenceTimers.delete(jid)
  }
  await updatePresence(jid, 'paused')
}

async function fetchGroupMetadata(groupJid) {
  if (groupCache.has(groupJid)) return groupCache.get(groupJid)
  try {
    const metadata = await sock.groupMetadata(groupJid)
    groupCache.set(groupJid, metadata)
    return metadata
  } catch (error) {
    logError('Fetch Group Metadata', null, groupJid, error.message)
    return null
  }
}

function getOwnerJid() {
  if (!CONFIG.OWNER_NUMBER) return null
  let ownerNumber = CONFIG.OWNER_NUMBER.toString()
  ownerNumber = ownerNumber.replace(/[+\s]/g, '')
  ownerNumber = ownerNumber.replace(/[^0-9]/g, '')
  return `${ownerNumber}@s.whatsapp.net`
}

async function start() {
  try {
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR)
    const { version } = await fetchLatestBaileysVersion()
    sock = makeWASocket({
      version,
      auth: state,
      logger: Pino({ level: 'silent' }),
      browser: ['Sage-Bot-v3', 'Chrome', '3.0.0'],
      printQRInTerminal: false,
      markOnlineOnConnect: false
    })
    sock.ev.on('creds.update', saveCreds)
    sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (connection === 'close') {
        const r = new Boom(lastDisconnect?.error)?.output?.statusCode
        let reason = 'Unknown'
        if (r === DisconnectReason.connectionClosed) reason = 'Connection Closed'
        else if (r === DisconnectReason.connectionLost) reason = 'Connection Lost'
        else if (r === DisconnectReason.restartRequired) reason = 'Restart Required'
        else if (r === DisconnectReason.timedOut) reason = 'Timed Out'
        logConnection('reconnecting', { reason, attempt: 1, delay: 5 })
        if (r === DisconnectReason.connectionClosed || r === DisconnectReason.connectionLost || r === DisconnectReason.restartRequired || r === DisconnectReason.timedOut) {
          setTimeout(start, 5000)
        } else {
          logError('Connection', null, null, `Unrecoverable disconnect: ${lastDisconnect?.error}`)
          process.exit(1)
        }
      } else if (connection === 'open') {
        console.log('✅ Connected to WhatsApp')
        if (sock.user?.id) {
          const cleanUserJid = getCleanJid(sock.user.id)
          OWNER_NUMBER = getPhoneFromJid(cleanUserJid)
          OWNER_LIDS = CONFIG.USER_LID || []
          if (sock.user.lid) {
            const cleanLid = getCleanJid(sock.user.lid)
            if (!OWNER_LIDS.includes(cleanLid)) OWNER_LIDS.push(cleanLid)
            phoneToLidMap.set(OWNER_NUMBER, cleanLid)
            lidToPhoneMap.set(cleanLid, OWNER_NUMBER)
          }
          OWNER_FULL_JID = cleanUserJid
          
          logConnection('connected', {
            number: OWNER_NUMBER,
            lid: OWNER_LIDS[0] || 'N/A',
            mode: CONFIG.MODE,
            commands: commands.size
          })
        }
        const date = moment().tz(CONFIG.TZ).format('DD/MM/YYYY')
        const time = moment().tz(CONFIG.TZ).format('HH:mm:ss')
        const totalCmds = commands.size
        const prefixInfo = CONFIG.PREFIXES.length > 0 ? `Prefixes: [${CONFIG.PREFIXES.join(', ')}]` : 'Prefixes: [No Prefix]'
        const connInfo = `🤖 *SAGE-BOT v3 IS ONLINE*\n\n*👤 Developer:* ${DEVELOPER}\n*⚡ Powered By:* ${STUDIO}\n*🙏 Credits:* ${CREDITS}\n\n*🚀 Version:* ${BOT_VERSION}\n*📌 Commands:* ${totalCmds}\n*⚙️ ${prefixInfo}*\n*👑 Mode:* ${CONFIG.MODE}\n*📞 Anticall:* ${CONFIG.ANTICALL}\n*🗑️ Antidelete:* ${CONFIG.ANTIDELETE}\n*✏️ Antiedit:* ${CONFIG.ANTIEDIT}\n*📖 Auto Read:* ${CONFIG.AUTO_READ}\n*👁️ Auto View:* ${CONFIG.AUTO_VIEW}\n*❤️ Auto Like:* ${CONFIG.AUTO_LIKE}\n*💬 DM Presence:* ${CONFIG.DM_PRESENCE || 'none'}\n*👥 Group Presence:* ${CONFIG.GRP_PRESENCE || 'none'}\n*📅 Date:* ${date}\n*⏰ Time:* ${time}`
        if (CONFIG.OWNER_NUMBER) {
          setTimeout(async () => {
            try {
              const ownerJid = getOwnerJid()
              if (ownerJid) {
                await sock.sendMessage(ownerJid, {
                  text: connInfo,
                  contextInfo: {
                    forwardingScore: 1,
                    isForwarded: true,
                    forwardedNewsletterMessageInfo: {
                      newsletterJid: '120363238139244263@newsletter',
                      newsletterName: 'Sage-Bot v3',
                      serverMessageId: -1
                    }
                  }
                })
                console.log(`✅ Start message sent to owner: ${ownerJid}`)
              }
            } catch (err) {
              logError('Send Connection Message', null, null, err.message)
            }
          }, 2000)
        }
      }
    })
    if (CONFIG.ANTICALL === true) {
      sock.ev.on('call', async (callData) => {
        try {
          for (const call of callData) {
            const callId = call.id
            const callFrom = call.from
            if (isAllowedCaller(callFrom)) {
              console.log(`✅ Allowed caller ${callFrom} - call not rejected`)
              continue
            }
            await sock.rejectCall(callId, callFrom)
            console.log(`❌ Auto-rejected call from ${callFrom}`)
          }
        } catch (error) {
          logError('Call Reject', null, null, error.message)
        }
      })
    }
    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      const isEdit = type === 'edit'
      const uniqueMessages = []
      const seenIds = new Set()
      for (const msg of messages) {
        const msgId = msg.key.id
        if (!seenIds.has(msgId)) {
          seenIds.add(msgId)
          uniqueMessages.push(msg)
        } else {
          console.log(`⏩ Skipping duplicate message ID: ${msgId}`)
          continue
        }
      } 
      for (const msg of uniqueMessages) {
        const isStatusBroadcast = msg.key?.remoteJid === 'status@broadcast' || msg.key?.remoteJidAlt === 'status@broadcast'
        if (isStatusBroadcast) {
          await processStatusMessage(msg, sock)
          continue
        }
        
        if (!msg.message) continue
        
        // 🔥 NEW USER WELCOME STARTS HERE
        if (!global.seenUsers) global.seenUsers = new Set();

        const senderJid = getRealSenderJid(msg);
        const isFromMe = msg.key?.fromMe;

        if (!isFromMe && !global.seenUsers.has(senderJid)) {
          global.seenUsers.add(senderJid);
          saveSeenUsers();

          const welcomeMessage = `👽 *Yo! You just unlocked Sage-Bot v3.*

Built by *Sage Dickson*.
Powered by *Digital Dynamo Lab*.
Made in space by aliens. Brought to Earth by a guy who refused to quit. 💀

Forged in the dark. Ready when you are. 🌙

📌 *How I work:*
All my commands start with a *full stop (.)*
Example: *.ping* — try it right now.

📌 *What I can do:*
• Download music & videos 🎵
• Create stickers 🖼️
• Search Google 🔍
• Manage groups 👥
• AI chat 🧠
• And way more…

📍 *Start here:*
› *.menu* — see everything I got
› *.about* — know the story
› *.ping* — test my speed

⚡ 100% free. Always.

---

⚠️ *Always remember to use the full stop (.) before any request.*

🆘 If you don't understand, message the bot owner on *+263780597802* so they can teach you how to request music and get it instantly.

💡 But if you're smart — type *.about*, read the quick notes, and you're good to go. 🚀🔥`;

          await sock.sendMessage(from, { text: welcomeMessage });
        }
        // 🔥 NEW USER WELCOME ENDS HERE
        
        if (CONFIG.ANTIDELETE === true && msg.message?.protocolMessage) {
          const protocolType = msg.message.protocolMessage.type
          if (protocolType === 0) {
            await handleDeletedMessage(msg, sock, getRealSenderJid, getOwnerJid, lidToPhoneMap)
            continue
          }
          if (protocolType === 14) {
            await handleEditedMessage(msg, sock, getRealSenderJid, getOwnerJid, lidToPhoneMap)
            continue
          }
        }
        
        const typeMsg = Object.keys(msg.message || {})[0] || 'unknown'
        const from = msg.key.remoteJid
        const isGroup = from.endsWith('@g.us')
        const senderJid = getRealSenderJid(msg)
        const isFromMe = msg.key?.fromMe
        
        if (!isFromMe && !isEdit && CONFIG.AUTO_READ === true) {
          await autoReadMessages([msg.key])
        }
        
        if (!isFromMe && type !== 'edit' && shouldShowPresence(isGroup)) {
          await setChatPresence(from, isGroup)
        }
        
        let senderName = msg.pushName || 'Unknown'
        let chatName = from.split('@')[0]
        
        if (isGroup) {
          try {
            const metadata = await fetchGroupMetadata(from)
            if (metadata) {
              chatName = metadata.subject || 'Group'
            }
          } catch (error) {
            logError('Fetch Group Name', null, from, error.message)
          }
          if (senderJid && senderJid !== from) {
            try {
              const metadata = await fetchGroupMetadata(from)
              if (metadata && metadata.participants) {
                const participant = metadata.participants.find(p => p.id === senderJid)
                if (participant) {
                  senderName = participant.name || participant.notify || msg.pushName || 'Unknown'
                } else {
                  senderName = msg.pushName || 'Unknown'
                }
              } else {
                senderName = msg.pushName || 'Unknown'
              }
            } catch (error) {
              logError('Get Participant Info', null, senderJid, error.message)
              senderName = msg.pushName || 'Unknown'
            }
          }
        } else {
          if (!isFromMe) {
            senderName = msg.pushName || senderName
            chatName = msg.pushName || chatName
          } else {
            senderName = 'Me'
            chatName = 'Me'
          }
        }
        
        const body =
          msg.message.conversation ||
          msg.message.extendedTextMessage?.text ||
          msg.message.imageMessage?.caption ||
          msg.message.videoMessage?.caption ||
          msg.message.buttonsResponseMessage?.selectedButtonId ||
          msg.message.listResponseMessage?.singleSelectReply?.selectedRowId ||
          msg.message.templateButtonReplyMessage?.selectedId ||
          ''
        
        // 🔥 DEBUG: Log everything about the message
        console.log(`📩 MESSAGE RECEIVED:
          - from: ${from}
          - isGroup: ${isGroup}
          - senderJid: ${senderJid}
          - isFromMe: ${isFromMe}
          - body: "${body}"
          - typeMsg: ${typeMsg}
          - hasMessage: ${!!msg.message}
          - keys: ${Object.keys(msg.message || {})}
        `)
        
        if (!isEdit) {
          messageStore.set(msg.key.id, {
            ...msg,
            timestamp: Date.now()
          })
        }
        
        cleanMessageStore()
        
        if (!body) {
          if (typeMsg === 'audioMessage' && !isFromMe && shouldShowPresence(isGroup)) {
            const presenceType = getPresenceType(isGroup)
            if (presenceType === 'recording') {
              await setChatPresence(from, isGroup)
              setTimeout(() => clearChatPresence(from), 5000)
            }
          }
          continue
        }
        
        const sockUserJid = sock.user?.id
        let groupName = ''
        let isGroupChat = false
        if (from.endsWith('@g.us')) {
          isGroupChat = true
          try {
            const metadata = await sock.groupMetadata(from)
            const participant = metadata.participants.find(p => p.id === senderJid)
            if (participant) {
              senderName = participant.name || participant.notify || senderName
            }
            groupName = metadata.subject
          } catch {
            groupName = 'Unknown Group'
          }
        }
        
        const displaySenderJid = isFromMe ? sock.user?.id : senderJid
        
        formatLogMessage(
          isGroupChat ? 'GROUP' : 'PRIVATE',
          from,
          displaySenderJid,
          senderName,
          body,
          isGroupChat,
          groupName,
          msg.key.id,
          typeMsg
        )
        
        try {
          const statusReplied = await handleStatusReply(msg, sock, senderJid)
          if (statusReplied) {
            continue
          }
        } catch (err) {
          logError('Status Save/Send Reply', null, null, err.message)
        }
        
        let isCommand = false
        let commandBody = body
        let isSuperDevCommand = false
        
        if (body.startsWith('$') && isDevUser(senderJid)) {
          isCommand = true
          isSuperDevCommand = true
          commandBody = body.slice(1)
        }
        else if (CONFIG.PREFIXES.length > 0) {
          for (const prefix of CONFIG.PREFIXES) {
            if (body.startsWith(prefix)) {
              isCommand = true
              commandBody = body.slice(prefix.length)
              break
            }
          }
        } else {
          isCommand = true
          commandBody = body
        }
        
        // 🔥 CHECK IF BOT IS ASLEEP
        if (isBotAsleep()) {
          await sock.sendMessage(from, { text: '😴 I\'m sleeping right now. Try again later!' });
          continue;
        }
        
        if (!isCommand) {
          if (shouldShowPresence(isGroup)) {
            setTimeout(() => clearChatPresence(from), 5000)
          }
          continue
        }
        
        if (CONFIG.MODE === 'private') {
          const isAllowed = isAllowedUser(msg, sockUserJid)
          if (!isAllowed) {
            logError('Unauthorized Access', null, senderJid, 'User not authorized in private mode')
            if (shouldShowPresence(isGroup)) {
              setTimeout(() => clearChatPresence(from), 5000)
            }
            continue
          }
        }
        
        const [cmdName, ...args] = commandBody.trim().split(/\s+/)
        const name = commandAliases.get(cmdName.toLowerCase()) || cmdName.toLowerCase()
        const command = commands.get(name)
        
        if (!command) {
          if (shouldShowPresence(isGroup)) {
            setTimeout(() => clearChatPresence(from), 5000)
          }
          continue
        }
        
        const commandKey = `${msg.key.id}_${name}`
        if (executingCommands.has(commandKey)) {
          console.log(`⏩ Command ${name} already executing for ${msg.key.id}`)
          if (shouldShowPresence(isGroup)) {
            setTimeout(() => clearChatPresence(from), 5000)
          }
          continue
        }
        
        executingCommands.add(commandKey)
        
        if (isSuperDevCommand) {
          console.log(`⚡ Super dev command detected from: ${senderJid}`)
        }
        
        const senderNumber = getSenderPhone(senderJid)
        const isOwner = isDevUser(senderJid) || senderNumber === OWNER_NUMBER;

        const displayNumber = senderNumber === '120363399604046397' ? 'Unknown' : senderNumber
        logCommand(senderName, displayNumber, cmdName, isGroupChat ? groupName : 'Private Chat', groupName)
        
        await sock.sendMessage(msg.key.remoteJid, {
          react: {
            text: '⚡',
            key: msg.key
          }
        })
        
        try {
          await command.execute({
            sock,
            from,
            msg,
            args,
            text: args.join(' '),
            commands,
            config: CONFIG,
            global,
            isOwner,
            sender: senderJid,
            senderNumber: senderNumber
          })
        } catch (error) {
          logError('Command Execution', cmdName, senderJid, error.message)
          await sock.sendMessage(from, { text: '❌ Command error' })
        } finally {
          setTimeout(() => {
            executingCommands.delete(commandKey)
          }, 30000)
          if (shouldShowPresence(isGroup)) {
            setTimeout(() => clearChatPresence(from), 5000)
          }
        }
      }
    })
  } catch (error) {
    logError('Bot Startup', null, null, error.message)
    setTimeout(start, 10000)
  }
}

process.on('SIGINT', async () => {
  console.log('\n🛑 Shutting down...')
  process.exit(0)
})

process.on('SIGTERM', async () => {
  console.log('\n🛑 Received termination signal')
  process.exit(0)
})

start()
