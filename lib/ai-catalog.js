'use strict'

const path = require('node:path')

// 本机能"认出来"的 AI 软件 / 平台名录。
// 用途只有一个：让挂件在别人电脑上也能把装了的 AI 工具叫出名字，
// 而不是只显示一个陌生目录。这里不采集任何数据，条目只在本机比对。
//
// 每一行：
//   id        稳定标识（用于计时、图标配色、去重）
//   label     显示名
//   kind      chat / ide / cli / local / image / video / audio / office / platform / search / agent
//   procs     进程名（不带 .exe，Windows 任务管理器里那个名字）
//   dirs      可能的安装/配置目录；~ 是用户目录，$APPDATA / $LOCAL / $PF 是环境变量
//   domains   网页版域名（用于从浏览器历史里认出来）
//
// 目录名宁少勿多：写错了只是这一条永远不出现，不会误报。进程名和域名同理。

const rows = [
  // ---------- 通用聊天 / 助手（桌面 + 网页） ----------
  ['chatgpt', 'ChatGPT', 'chat', 'ChatGPT', '$APPDATA/ChatGPT|$LOCAL/Programs/ChatGPT|$LOCAL/OpenAI', 'chatgpt.com|chat.openai.com'],
  ['claude', 'Claude', 'chat', 'Claude', '$APPDATA/Claude|$LOCAL/Claude|$LOCAL/Programs/Claude', 'claude.ai'],
  ['gemini', 'Gemini', 'chat', 'Gemini', '$APPDATA/gemini|$LOCAL/Programs/Gemini', 'gemini.google.com'],
  ['copilot', 'Microsoft Copilot', 'chat', 'Copilot', '$LOCAL/Microsoft/Copilot|$LOCAL/Programs/Copilot', 'copilot.microsoft.com'],
  ['perplexity', 'Perplexity', 'search', 'Perplexity', '$APPDATA/Perplexity|$LOCAL/Programs/Perplexity', 'perplexity.ai'],
  ['grok', 'Grok', 'chat', 'Grok', '', 'grok.com|x.com'],
  ['meta-ai', 'Meta AI', 'chat', 'Meta AI', '', 'meta.ai'],
  ['lechat', 'Le Chat (Mistral)', 'chat', 'Mistral', '', 'chat.mistral.ai'],
  ['poe', 'Poe', 'chat', 'Poe', '$APPDATA/Poe', 'poe.com'],
  ['character', 'Character.AI', 'chat', 'Character', '', 'character.ai'],
  ['pi', 'Pi', 'chat', 'Pi', '', 'pi.ai'],
  ['you', 'You.com', 'search', 'You', '', 'you.com'],
  ['phind', 'Phind', 'search', 'Phind', '', 'phind.com'],
  ['kagi', 'Kagi', 'search', 'Kagi', '', 'kagi.com'],
  ['monica', 'Monica', 'chat', 'Monica', '$LOCAL/Monica|$APPDATA/Monica', 'monica.im'],
  ['sider', 'Sider', 'chat', 'Sider', '$LOCAL/Sider|$APPDATA/Sider', 'sider.ai'],
  ['maxai', 'MaxAI', 'chat', 'MaxAI', '', 'maxai.me'],
  ['merlin', 'Merlin', 'chat', 'Merlin', '', 'merlin.foyer.work'],
  ['huggingchat', 'HuggingChat', 'chat', 'HuggingChat', '', 'huggingface.co/chat'],
  ['deepseek', 'DeepSeek', 'chat', 'DeepSeek', '$APPDATA/DeepSeek|$LOCAL/DeepSeek', 'deepseek.com|chat.deepseek.com'],
  ['doubao', '豆包', 'chat', 'Doubao|豆包', '$APPDATA/Doubao|$LOCAL/Doubao', 'doubao.com'],
  ['kimi', 'Kimi', 'chat', 'Kimi', '$APPDATA/Kimi|$LOCAL/Kimi|$LOCAL/Programs/Kimi', 'kimi.com|kimi.moonshot.cn'],
  ['tongyi', '通义千问', 'chat', '通义|Qwen', '$APPDATA/Qwen|$LOCAL/Qwen', 'tongyi.aliyun.com|chat.qwen.ai'],
  ['ernie', '文心一言', 'chat', '文心一言|ERNIE', '$APPDATA/ERNIE', 'yiyan.baidu.com'],
  ['chatglm', '智谱清言', 'chat', 'ChatGLM|智谱清言', '$APPDATA/ChatGLM', 'chatglm.cn'],
  ['spark', '讯飞星火', 'chat', '星火|Spark', '$APPDATA/Spark', 'xinghuo.xfyun.cn'],
  ['yuanbao', '腾讯元宝', 'chat', '元宝|Yuanbao', '$APPDATA/Yuanbao', 'yuanbao.tencent.com'],
  ['metaso', '秘塔', 'search', '秘塔|Metaso', '', 'metaso.cn'],
  ['tiangong', '天工 AI', 'chat', '天工|Tiangong', '', 'tiangong.cn'],
  ['hailuo', '海螺 AI', 'video', '海螺|Hailuo', '', 'hailuoai.video'],
  ['yuewen', '跃问', 'chat', '跃问', '', 'yuewen.cn'],
  ['baichuan', '百川智能', 'chat', '百川|Baichuan', '', 'baichuan-ai.com'],
  ['so360', '360 智脑', 'chat', '360智脑', '', 'chat.360.com'],
  ['zhihu', '知乎直答', 'search', '知乎直答', '', 'zhida.zhihu.com'],
  ['quark', '夸克 AI', 'search', '夸克|Quark', '$APPDATA/Quark|$LOCAL/Quark', 'quark.cn'],
  ['elicit', 'Elicit', 'search', 'Elicit', '', 'elicit.com'],
  ['consensus', 'Consensus', 'search', '', '', 'consensus.app'],
  ['scispace', 'SciSpace', 'search', '', '', 'typeset.io|scispace.com'],
  ['chatpdf', 'ChatPDF', 'search', '', '', 'chatpdf.com'],
  ['humata', 'Humata', 'search', '', '', 'humata.ai'],
  ['chatdoc', 'ChatDOC', 'search', '', '', 'chatdoc.com'],
  ['askyourpdf', 'AskYourPDF', 'search', '', '', 'askyourpdf.com'],

  // ---------- 编程 / IDE / CLI ----------
  ['dsh', 'DeepSeek Harness', 'cli', 'DeepSeek Harness', '~/.dsh', ''],
  ['opencode', 'OpenCode', 'cli', 'opencode', '~/.local/share/opencode|$LOCAL/opencode', 'opencode.ai'],
  ['codex', 'Codex CLI', 'cli', 'codex', '~/.codex', 'openai.com/codex'],
  ['claude-code', 'Claude Code', 'cli', 'claude', '~/.claude', 'claude.com/claude-code'],
  ['antigravity', 'Antigravity', 'ide', 'Antigravity|language_server', '~/.gemini/antigravity|$APPDATA/Antigravity|$LOCAL/antigravity', 'antigravity.google'],
  ['command-code', 'Command Code', 'cli', 'commandcode', '~/.commandcode', 'commandcode.ai'],
  ['gemini-cli', 'Gemini CLI', 'cli', 'gemini', '~/.gemini', 'github.com/google-gemini/gemini-cli'],
  ['qwen-code', 'Qwen Code', 'cli', 'qwen', '~/.qwen', 'qwen.ai'],
  ['iflow', 'iFlow CLI', 'cli', 'iFlow', '~/.iflow', 'iflow.cn'],
  ['copilot-cli', 'GitHub Copilot CLI', 'cli', 'copilot', '~/.copilot', 'github.com/features/copilot'],
  ['aider', 'Aider', 'cli', 'aider', '~/.aider.chat.history.md|~/.aider', 'aider.chat'],
  ['openhands', 'OpenHands', 'cli', 'OpenHands', '~/.openhands', 'all-hands.dev'],
  ['goose', 'Goose', 'cli', 'goose', '~/.config/goose', 'block.github.io/goose'],
  ['plandex', 'Plandex', 'cli', 'plandex', '~/.plandex', 'plandex.ai'],
  ['gpt-engineer', 'GPT Engineer', 'cli', 'gpt-engineer', '', 'github.com/AntonOsika/gpt-engineer'],
  ['smol', 'Smol Developer', 'cli', '', '', 'github.com/smol-ai/developer'],
  ['mentat', 'Mentat', 'cli', 'mentat', '~/.mentat', 'mentat.ai'],
  ['cody', 'Sourcegraph Cody', 'ide', 'Cody', '$APPDATA/Code/User/globalStorage/sourcegraph.cody-ai', 'sourcegraph.com'],
  ['cursor', 'Cursor', 'ide', 'Cursor', '$APPDATA/Cursor|$LOCAL/Programs/Cursor|~/.cursor', 'cursor.com'],
  ['windsurf', 'Windsurf', 'ide', 'Windsurf', '$APPDATA/Windsurf|$LOCAL/Programs/Windsurf', 'windsurf.com|codeium.com'],
  ['trae', 'Trae', 'ide', 'Trae CN|Trae|Trae CN Beta', '$APPDATA/Trae CN|$APPDATA/Trae|~/.trae-cn|~/.trae', 'trae.ai'],
  ['qoder', 'Qoder', 'ide', 'Qoder CN|Qoder', '$APPDATA/Qoder|$APPDATA/com.qodercn.app.stable|~/.qoder-cn', 'qoder.com'],
  ['kiro', 'Kiro', 'ide', 'Kiro', '$APPDATA/Kiro', 'kiro.dev'],
  ['zed', 'Zed', 'ide', 'Zed', '$LOCAL/Zed|~/.zed', 'zed.dev'],
  ['void', 'Void', 'ide', 'Void', '$APPDATA/Void', 'voideditor.com'],
  ['pear', 'PearAI', 'ide', 'PearAI', '$APPDATA/PearAI', 'trypear.ai'],
  ['cline', 'Cline', 'ide', 'Cline', '$APPDATA/Code/User/globalStorage/saoudrizwan.claude-dev', 'cline.bot'],
  ['roo', 'Roo Code', 'ide', 'Roo', '$APPDATA/Code/User/globalStorage/rooveterinaryinc.roo-cline', 'roocode.com'],
  ['kilo', 'Kilo Code', 'ide', 'Kilo', '$APPDATA/Code/User/globalStorage/kilocode.kilo-code', 'kilocode.ai'],
  ['continue', 'Continue', 'ide', 'Continue', '~/.continue', 'continue.dev'],
  ['augment', 'Augment Code', 'ide', 'Augment', '$APPDATA/Code/User/globalStorage/augment.vscode-augment', 'augmentcode.com'],
  ['tabnine', 'Tabnine', 'ide', 'Tabnine', '$APPDATA/Tabnine', 'tabnine.com'],
  ['supermaven', 'Supermaven', 'ide', 'Supermaven', '$APPDATA/Code/User/globalStorage/supermaven.supermaven', 'supermaven.com'],
  ['codeium', 'Codeium', 'ide', 'Codeium', '$APPDATA/Codeium', 'codeium.com'],
  ['codegeex', 'CodeGeeX', 'ide', 'CodeGeeX', '~/.codegeex', 'codegeex.cn'],
  ['lingma', '通义灵码', 'ide', 'Lingma', '$APPDATA/Code/User/globalStorage/alibaba-cloud.tongyi-lingma', 'lingma.aliyun.com'],
  ['comate', '文心快码', 'ide', 'Comate', '$APPDATA/Code/User/globalStorage/baidu-comate', 'comate.baidu.com'],
  ['marscode', '豆包 MarsCode', 'ide', 'MarsCode', '$APPDATA/Code/User/globalStorage/marscode.marscode-extension', 'marscode.cn'],
  ['codebuddy', 'CodeBuddy', 'ide', 'CodeBuddy', '~/.codebuddy|$LOCAL/CodeBuddyExtension', 'codebuddy.ai'],
  ['replit', 'Replit Agent', 'ide', '', '', 'replit.com'],
  ['bolt', 'Bolt.new', 'ide', '', '', 'bolt.new'],
  ['lovable', 'Lovable', 'ide', '', '', 'lovable.dev'],
  ['v0', 'v0', 'ide', '', '', 'v0.dev'],
  ['firebase-studio', 'Firebase Studio', 'ide', '', '', 'firebase.studio'],
  ['google-ai-studio', 'Google AI Studio', 'ide', '', '', 'aistudio.google.com'],
  ['gitlab-duo', 'GitLab Duo', 'ide', '', '', 'gitlab.com'],

  // ---------- 本地模型 / 自托管 ----------
  ['ollama', 'Ollama', 'local', 'ollama', '~/.ollama', 'ollama.com'],
  ['lmstudio', 'LM Studio', 'local', 'LM Studio|lmstudio', '~/.lmstudio|$APPDATA/LM Studio', 'lmstudio.ai'],
  ['jan', 'Jan', 'local', 'Jan', '$APPDATA/Jan', 'jan.ai'],
  ['gpt4all', 'GPT4All', 'local', 'GPT4All', '$LOCAL/nomic.ai/GPT4All', 'gpt4all.io'],
  ['msty', 'Msty', 'local', 'Msty', '$APPDATA/Msty', 'msty.app'],
  ['anythingllm', 'AnythingLLM', 'local', 'AnythingLLM', '$APPDATA/anythingllm-desktop|~/.anythingllm', 'anythingllm.com'],
  ['localai', 'LocalAI', 'local', 'LocalAI', '~/.localai', 'localai.io'],
  ['textgen', 'Text generation webui', 'local', 'text-generation-webui', '~/text-generation-webui|~/text-generation-webui-main', 'github.com/oobabooga/text-generation-webui'],
  ['sillytavern', 'SillyTavern', 'local', 'SillyTavern', '~/SillyTavern', 'sillytavern.app'],
  ['koboldcpp', 'KoboldCpp', 'local', 'koboldcpp', '~/KoboldCpp', 'github.com/LostRuins/koboldcpp'],
  ['llamacpp', 'llama.cpp', 'local', 'llama-server|llama-cli', '~/llama.cpp', 'github.com/ggml-org/llama.cpp'],
  ['vllm', 'vLLM', 'local', 'vllm', '~/.cache/vllm', 'docs.vllm.ai'],
  ['openwebui', 'Open WebUI', 'local', 'open-webui', '~/.open-webui', 'openwebui.com'],
  ['librechat', 'LibreChat', 'local', 'LibreChat', '~/LibreChat', 'librechat.ai'],
  ['dify', 'Dify', 'local', 'dify', '~/dify', 'dify.ai'],
  ['fastgpt', 'FastGPT', 'local', 'FastGPT', '~/FastGPT', 'fastgpt.in'],
  ['langflow', 'Langflow', 'local', 'Langflow', '~/.langflow', 'langflow.org'],
  ['flowise', 'Flowise', 'local', 'Flowise', '~/.flowise', 'flowiseai.com'],
  ['n8n', 'n8n', 'local', 'n8n', '~/.n8n', 'n8n.io'],
  ['cherry', 'Cherry Studio', 'local', 'Cherry Studio|CherryStudio', '$APPDATA/CherryStudio', 'cherry-ai.com'],
  ['chatbox', 'Chatbox', 'local', 'Chatbox', '$APPDATA/chatbox|$APPDATA/xyz.chatboxapp.app', 'chatboxai.app'],
  ['lobechat', 'LobeChat', 'local', 'LobeChat', '~/.lobehub', 'lobehub.com'],
  ['nextchat', 'NextChat', 'local', 'NextChat', '', 'nextchat.dev'],
  ['openai-translator', 'OpenAI Translator', 'local', 'OpenAI Translator', '$APPDATA/OpenAI Translator', 'github.com/openai-translator/openai-translator'],
  ['bob', 'Bob', 'local', 'Bob', '', 'bobtranslate.com'],
  ['pot', 'Pot', 'local', 'Pot', '$APPDATA/pot-app', 'pot-app.com'],

  // ---------- 图像 / 视频 / 音频 ----------
  ['comfyui', 'ComfyUI', 'image', 'ComfyUI', '~/ComfyUI|~/Documents/ComfyUI|~/ComfyUI_windows_portable|$LOCAL/comfy-cli', 'comfy.org'],
  ['a1111', 'Stable Diffusion WebUI', 'image', 'webui', '~/stable-diffusion-webui', 'github.com/AUTOMATIC1111/stable-diffusion-webui'],
  ['fooocus', 'Fooocus', 'image', 'Fooocus', '~/Fooocus', 'github.com/lllyasviel/Fooocus'],
  ['invokeai', 'InvokeAI', 'image', 'InvokeAI', '~/invokeai|~/.invokeai', 'invoke.ai'],
  ['sdnext', 'SD.Next', 'image', 'sdnext', '~/sdnext', 'github.com/vladmandic/sdnext'],
  ['forge', 'SD WebUI Forge', 'image', 'forge', '~/stable-diffusion-webui-forge', 'github.com/lllyasviel/stable-diffusion-webui-forge'],
  ['krita', 'Krita AI', 'image', 'krita', '$APPDATA/krita', 'krita.org'],
  ['photoshop', 'Photoshop', 'image', 'Photoshop', '', 'adobe.com'],
  ['jimeng', '即梦', 'image', '即梦|Jimeng', '', 'jimeng.jianying.com'],
  ['kling', '可灵', 'video', '可灵|Kling', '', 'klingai.com'],
  ['vidu', 'Vidu', 'video', 'Vidu', '', 'vidu.studio'],
  ['runway', 'Runway', 'video', 'Runway', '', 'runwayml.com'],
  ['pika', 'Pika', 'video', 'Pika', '', 'pika.art'],
  ['luma', 'Luma', 'video', 'Luma', '', 'lumalabs.ai'],
  ['pixverse', 'PixVerse', 'video', 'PixVerse', '', 'pixverse.ai'],
  ['haiper', 'Haiper', 'video', 'Haiper', '', 'haiper.ai'],
  ['jianying', '剪映', 'video', '剪映|Jianying', '$LOCAL/JianyingPro|$APPDATA/JianyingPro', 'capcut.cn'],
  ['capcut', 'CapCut', 'video', 'CapCut', '$LOCAL/CapCut|$APPDATA/CapCut', 'capcut.com'],
  ['descript', 'Descript', 'audio', 'Descript', '$APPDATA/Descript', 'descript.com'],
  ['elevenlabs', 'ElevenLabs', 'audio', 'ElevenLabs', '', 'elevenlabs.io'],
  ['suno', 'Suno', 'audio', 'Suno', '', 'suno.com'],
  ['udio', 'Udio', 'audio', 'Udio', '', 'udio.com'],
  ['heygen', 'HeyGen', 'video', 'HeyGen', '', 'heygen.com'],
  ['did', 'D-ID', 'video', 'D-ID', '', 'd-id.com'],
  ['synthesia', 'Synthesia', 'video', 'Synthesia', '', 'synthesia.io'],

  // ---------- 平台 / API / 聚合 ----------
  ['openrouter', 'OpenRouter', 'platform', '', '', 'openrouter.ai'],
  ['together', 'Together AI', 'platform', '', '', 'together.ai'],
  ['fireworks', 'Fireworks', 'platform', '', '', 'fireworks.ai'],
  ['replicate', 'Replicate', 'platform', '', '', 'replicate.com'],
  ['huggingface', 'Hugging Face', 'platform', '', '', 'huggingface.co'],
  ['modelscope', 'ModelScope', 'platform', '', '', 'modelscope.cn'],
  ['siliconflow', '硅基流动', 'platform', '', '', 'siliconflow.cn'],
  ['volcengine', '火山方舟', 'platform', '', '', 'volcengine.com'],
  ['bailian', '阿里百炼', 'platform', '', '', 'bailian.aliyun.com'],
  ['qianfan', '百度千帆', 'platform', '', '', 'qianfan.baidubce.com'],
  ['hunyuan', '腾讯混元', 'platform', '', '', 'hunyuan.tencent.com'],
  ['bigmodel', '智谱开放平台', 'platform', '', '', 'open.bigmodel.cn'],
  ['moonshot', '月之暗面', 'platform', '', '', 'platform.moonshot.cn'],
  ['minimax', 'MiniMax', 'platform', '', '', 'minimax.io'],
  ['baichuan-api', '百川开放平台', 'platform', '', '', 'platform.baichuan-ai.com'],
  ['stepfun', '阶跃星辰', 'platform', '', '', 'stepfun.com'],
  ['sensenova', '商汤日日新', 'platform', '', '', 'sensenova.cn'],
  ['01ai', '零一万物', 'platform', '', '', '01.ai'],
]

const CATALOG = rows.map(function (r) {
  return { id: r[0], label: r[1], kind: r[2], procs: r[3] ? r[3].split('|') : [], dirs: r[4] ? r[4].split('|') : [], domains: r[5] ? r[5].split('|') : [] }
})

const BY_ID = Object.create(null)
for (const c of CATALOG) BY_ID[c.id] = c

function resolveDir(dir) {
  if (!dir) return ''
  let s = dir
  if (s.startsWith('~/')) s = path.join(process.env.USERPROFILE || '', s.slice(2))
  else if (s.startsWith('$APPDATA/')) s = path.join(process.env.APPDATA || '', s.slice(9))
  else if (s.startsWith('$LOCAL/')) s = path.join(process.env.LOCALAPPDATA || '', s.slice(7))
  else if (s.startsWith('$PF/')) s = path.join(process.env.ProgramFiles || '', s.slice(4))
  return s.replace(/\//g, path.sep)
}

// 目录/进程名里的通用关键词：目录名不认识时，至少能判断"这看起来像个 AI 工具"
const AI_HINT = /(^|[^a-z])(ai|llm|gpt|chat|claude|gemini|qwen|kimi|moonshot|glm|deepseek|openai|anthropic|mistral|copilot|cursor|windsurf|trae|qoder|codebuddy|workbuddy|comfy|diffusion|stable.?diffusion|ollama|lm.?studio|cherry|chatbox|lobe|sillytavern|hunyuan|doubao|tongyi|lingma|marscode|antigravity|command.?code|perplexity|grok|poe|midjourney|runway|suno|elevenlabs)([^a-z]|$)/i

module.exports = { CATALOG, BY_ID, resolveDir, AI_HINT }
