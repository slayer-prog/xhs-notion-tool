import { useState, useEffect } from 'react';
import { BookOpen, Copy, Download, Type, Plus, X, Settings, ArrowRight, Loader2, Code, ChevronDown, ChevronUp, Save, Database, Key, Video } from 'lucide-react';

// Notion CSV 导出的标准列头
const NOTION_HEADERS = ['Name', 'Content', 'Author', 'URL', 'Tags', 'Date'];

const App = () => {
  // 输入状态
  const [rawInput, setRawInput] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [showDebug, setShowDebug] = useState(false);
  const [showConfig, setShowConfig] = useState(false);
  const [showMapping, setShowMapping] = useState(false); // 新增：显示字段映射设置
  
  // Notion 配置状态
  const [notionConfig, setNotionConfig] = useState({
    token: '',
    databaseId: '',
    // 字段映射 (默认值)
    mapTitle: 'Name',
    mapAuthor: 'Author',
    mapUrl: 'URL',
    mapTags: 'Tags',
    mapDate: 'Date'
  });

  // 解析后的数据状态
  const [parsedData, setParsedData] = useState({
    title: '',
    content: '',
    author: '',
    url: '',
    tags: [] as string[],
    date: new Date().toISOString().split('T')[0],
    images: [] as string[],
    video: '' as string,
  });

  // 调试信息状态
  const [debugInfo, setDebugInfo] = useState<{
    source: string;
    extractionPath?: string;
    rawJson?: any;
    error?: string;
  } | null>(null);

  const [notification, setNotification] = useState('');

  const [isMobile, setIsMobile] = useState(false);

  // 初始化加载配置 & 检查 URL 参数 (新增)
  useEffect(() => {
    // 1. 加载本地存储的配置
    const savedToken = localStorage.getItem('xhs_notion_token');
    const savedDbId = localStorage.getItem('xhs_notion_db_id');
    
    const savedMapTitle = localStorage.getItem('xhs_map_title');
    const savedMapAuthor = localStorage.getItem('xhs_map_author');
    const savedMapUrl = localStorage.getItem('xhs_map_url');
    const savedMapTags = localStorage.getItem('xhs_map_tags');
    const savedMapDate = localStorage.getItem('xhs_map_date');

    setNotionConfig(prev => ({
        ...prev,
        token: savedToken || '',
        databaseId: savedDbId || '',
        mapTitle: savedMapTitle || 'Name',
        mapAuthor: savedMapAuthor || 'Author',
        mapUrl: savedMapUrl || 'URL',
        mapTags: savedMapTags || 'Tags',
        mapDate: savedMapDate || 'Date',
    }));

    // 2. 检查 URL 参数 (方便配合 iOS 快捷指令或 URL Scheme跳转)
    // 支持 ?url=... 或 ?text=...
    if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const sharedUrl = params.get('url') || params.get('text');
        if (sharedUrl) {
            setRawInput(decodeURIComponent(sharedUrl));
            // 可选：如果希望自动触发解析，可以在这里添加逻辑，但为了安全通常建议用户手动点击
            showNotify('已自动填入链接，请点击解析');
        }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const media = window.matchMedia('(max-width: 768px)');
    const handleChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    setIsMobile(media.matches);
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  // 保存配置
  const saveConfig = () => {
    localStorage.setItem('xhs_notion_token', notionConfig.token);
    localStorage.setItem('xhs_notion_db_id', notionConfig.databaseId);
    
    localStorage.setItem('xhs_map_title', notionConfig.mapTitle);
    localStorage.setItem('xhs_map_author', notionConfig.mapAuthor);
    localStorage.setItem('xhs_map_url', notionConfig.mapUrl);
    localStorage.setItem('xhs_map_tags', notionConfig.mapTags);
    localStorage.setItem('xhs_map_date', notionConfig.mapDate);

    showNotify('配置已保存到本地');
    setShowConfig(false);
  };

  const showNotify = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(''), 3000);
  };

  // 尝试通过 CORS 代理获取网页标题和描述
  const fetchUrlMetadata = async (targetUrl: string) => {
    let htmlContent = '';
    let usedProxy = '';

    try {
      try {
        usedProxy = 'AllOrigins';
        const proxyUrl = `https://api.allorigins.win/get?url=${encodeURIComponent(targetUrl)}`;
        const response = await fetch(proxyUrl);
        if (!response.ok) throw new Error('Primary proxy error');
        const data = await response.json();
        htmlContent = data.contents;
      } catch (err) {
        console.warn("主要代理连接失败，正在尝试备用线路...", err);
        usedProxy = 'CorsProxy.io';
        const backupUrl = `https://corsproxy.io/?${encodeURIComponent(targetUrl)}`;
        const response = await fetch(backupUrl);
        if (!response.ok) throw new Error('Backup proxy error');
        htmlContent = await response.text();
      }

      if (!htmlContent) return null;

      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlContent, 'text/html');

      let result = {
        title: '',
        description: '',
        author: '',
        tags: [] as string[],
        images: [] as string[],
        video: '',
        date: '',
        debug: {
            source: `HTML 解析 (代理: ${usedProxy})`,
            extractionPath: 'Meta Tags (Fallback)',
            rawJson: null as any
        }
      };

      try {
        const scripts = doc.querySelectorAll('script');
        let foundState = false;

        for (let i = 0; i < scripts.length; i++) {
            const scriptContent = scripts[i].textContent || '';
            if (scriptContent.includes('__INITIAL_STATE__') || scriptContent.includes('window.__INITIAL_SSR_STATE__')) {
                let jsonStr = scriptContent.replace(/window\.__INITIAL_STATE__\s*=\s*/, '')
                                           .replace(/window\.__INITIAL_SSR_STATE__\s*=\s*/, '')
                                           .replace(/undefined/g, 'null');
                
                const lastBrace = jsonStr.lastIndexOf('}');
                if (lastBrace !== -1) {
                    jsonStr = jsonStr.substring(0, lastBrace + 1);
                }

                try {
                    const jsonData = JSON.parse(jsonStr);
                    
                    const findNoteObject = (obj: any): any => {
                        if (!obj || typeof obj !== 'object') return null;
                        if ('title' in obj && 'desc' in obj && 'tagList' in obj) {
                            return obj;
                        }
                        for (const key in obj) {
                            if (Object.prototype.hasOwnProperty.call(obj, key)) {
                                const found = findNoteObject(obj[key]);
                                if (found) return found;
                            }
                        }
                        return null;
                    };

                    let noteObj = null;
                    let path = '';

                    if (jsonData?.note?.note) {
                        noteObj = jsonData.note.note;
                        path = 'window.__INITIAL_STATE__.note.note';
                    } else if (jsonData?.noteData?.data?.noteItem) {
                        noteObj = jsonData.noteData.data.noteItem;
                        path = 'window.__INITIAL_STATE__.noteData.data.noteItem';
                    } else {
                        noteObj = findNoteObject(jsonData);
                        if (noteObj) path = 'Deep Search (Matched: title+desc+tagList)';
                    }

                    if (noteObj) {
                        result.title = noteObj.title || '';
                        result.description = noteObj.desc || '';
                        
                        if (noteObj.user && noteObj.user.nickname) {
                            result.author = noteObj.user.nickname;
                        } else if (noteObj.user && noteObj.user.name) {
                            result.author = noteObj.user.name;
                        } else if (noteObj.nickname) {
                            result.author = noteObj.nickname;
                        }
                        
                        if (noteObj.tagList && Array.isArray(noteObj.tagList)) {
                            result.tags = noteObj.tagList.map((t: any) => t.name);
                        }

                        if (noteObj.imageList && Array.isArray(noteObj.imageList)) {
                            result.images = noteObj.imageList.map((img: any) => {
                                return img.urlDefault || img.url || img.infoList?.[0]?.url || '';
                            }).filter((url: string) => url);
                        }

                        if (noteObj.type === 'video' || noteObj.video) {
                            const videoUrl = noteObj.video?.media?.stream?.h264?.[0]?.masterUrl || 
                                             noteObj.video?.consumer?.originVideoKey; 
                             if (videoUrl) {
                                 result.video = videoUrl;
                             }
                        }

                        if (noteObj.time || noteObj.lastUpdateTime) {
                            const timestamp = noteObj.time || noteObj.lastUpdateTime;
                            if (timestamp) {
                                try {
                                    result.date = new Date(timestamp).toISOString().split('T')[0];
                                } catch (e) {}
                            }
                        }
                        
                        result.debug.extractionPath = path;
                        result.debug.rawJson = noteObj; 
                        result.debug.source = `JSON State (代理: ${usedProxy})`;

                        foundState = true;
                        break;
                    }
                } catch (e) {
                    console.warn("JSON 解析失败", e);
                }
            }
        }
        
        if (foundState) return result;

      } catch (scriptErr) {
          console.warn("Script 解析步骤出错", scriptErr);
      }

      const ogTitle = doc.querySelector('meta[property="og:title"]')?.getAttribute('content');
      const titleTag = doc.querySelector('title')?.innerText;
      const ogDesc = doc.querySelector('meta[property="og:description"]')?.getAttribute('content');
      const metaDesc = doc.querySelector('meta[name="description"]')?.getAttribute('content');
      const authorMeta = doc.querySelector('meta[name="author"]')?.getAttribute('content');
      const keywords = doc.querySelector('meta[name="keywords"]')?.getAttribute('content');
      let metaTags: string[] = [];
      if (keywords) {
          metaTags = keywords.split(/,|，/).map(k => k.trim()).filter(k => k);
      }

      result.title = ogTitle || titleTag || '';
      result.description = ogDesc || metaDesc || '';
      result.author = authorMeta || '';
      result.tags = metaTags;

      return result;

    } catch (error: any) {
      return {
          title: '', description: '', author: '', tags: [], images: [], video: '', date: '',
          debug: { source: 'Error', extractionPath: 'None', error: error.message }
      };
    }
  };

  const parseInput = async () => {
    if (!rawInput.trim()) return;
    setIsParsing(true);
    setDebugInfo(null);

    let text = rawInput;
    let url = '';
    let title = '';
    let tags: string[] = [];
    let content = '';
    let author = ''; 

    const urlRegex = /(http[s]?:\/\/[^\s，。]+)/g;
    const urlMatch = text.match(urlRegex);
    if (urlMatch) {
      url = urlMatch[0];
      text = text.replace(url, ''); 
    }

    const tagRegex = /([#＃][^\s#＃，。]+)/g;
    const tagMatches = text.match(tagRegex);
    if (tagMatches) {
      const textTags = tagMatches.map(t => t.replace(/[#＃]/, ''));
      tags = [...tags, ...textTags];
    }

    const cleanText = text.trim();
    const lines = cleanText.split('\n').filter(l => l.trim() !== '');
    
    const bracketMatch = cleanText.match(/【(.*?)】/);
    if (bracketMatch) {
      title = bracketMatch[1];
      content = cleanText.replace(bracketMatch[0], '').trim();
    } else if (lines.length > 0) {
      const firstLine = lines[0];
      if (firstLine.length < 30) {
        title = firstLine;
        content = lines.slice(1).join('\n');
      } else {
        title = firstLine.substring(0, 20) + '...';
        content = cleanText;
      }
    }
    content = content.replace(/复制本条信息，打开小红书/g, '').trim();

    let isDeepParseSuccess = false;
    let debugData = { source: '仅文本解析', extractionPath: 'N/A' };
    let images: string[] = [];
    let video = '';
    let date = new Date().toISOString().split('T')[0];

    if (url) {
        const metadata = await fetchUrlMetadata(url);
        
        if (metadata) {
            if (metadata.title && (!title || title.length < 5 || title.includes('未命名'))) {
                title = metadata.title.replace(' - 小红书', '').replace(' - Red', '');
            }
            if (metadata.description && metadata.description.length > content.length) {
                content = metadata.description;
            }
            if (metadata.author) author = metadata.author;
            if (metadata.tags && metadata.tags.length > 0) {
                const combinedTags = [...tags, ...metadata.tags];
                tags = Array.from(new Set(combinedTags));
            }
            if (metadata.images && metadata.images.length > 0) images = metadata.images;
            if (metadata.video) video = metadata.video;
            if (metadata.date) date = metadata.date;
            
            // @ts-ignore
            if (metadata.debug) debugData = metadata.debug;
            
            if (metadata.title || (metadata as any).debug?.rawJson) {
                isDeepParseSuccess = true;
            }
        }
    }

    setParsedData({
      title: title || '未命名笔记',
      content,
      author: author || '未知作者',
      url,
      tags,
      images,
      video,
      date
    });
    
    // @ts-ignore
    setDebugInfo(debugData);
    setIsParsing(false);
    
    if (url && !isDeepParseSuccess) {
        showNotify('网络解析受限，已使用文本分析模式');
    } else {
        showNotify('智能解析完成！');
    }
  };

  // 写入 Notion
  const saveToNotion = async () => {
    if (!notionConfig.token || !notionConfig.databaseId) {
        setShowConfig(true);
        showNotify('请先配置 Notion Token 和 Database ID');
        return;
    }

    setIsSaving(true);

    try {
        // 构建 Page Properties (动态键名)
        const properties: any = {
            [notionConfig.mapTitle]: { "title": [{ "text": { "content": parsedData.title } }] }
        };

        // 仅在配置了列名时才添加对应属性
        if (notionConfig.mapUrl) {
            properties[notionConfig.mapUrl] = { "url": parsedData.url };
        }
        if (notionConfig.mapAuthor) {
            properties[notionConfig.mapAuthor] = { "rich_text": [{ "text": { "content": parsedData.author } }] };
        }
        if (notionConfig.mapTags && parsedData.tags.length > 0) {
            properties[notionConfig.mapTags] = { "multi_select": parsedData.tags.map(t => ({ "name": t })) };
        }
        if (notionConfig.mapDate && parsedData.date) {
            properties[notionConfig.mapDate] = { "date": { "start": parsedData.date } };
        }
        
        // 注意：Content 不作为 Property 写入，而是作为 Page Content (children)

        // 构建 Page Content (Blocks)
        const children: any[] = [];

        if (parsedData.video) {
            children.push({
                "object": "block",
                "type": "video",
                "video": { "type": "external", "external": { "url": parsedData.video } }
            });
        }

        if (parsedData.content) {
            const paragraphs = parsedData.content.split('\n').filter(p => p.trim());
            paragraphs.forEach(p => {
                 children.push({
                    "object": "block",
                    "type": "paragraph",
                    "paragraph": {
                        "rich_text": [{ "type": "text", "text": { "content": p.substring(0, 2000) } }]
                    }
                });
            });
        }

        parsedData.images.slice(0, 20).forEach(imgUrl => {
            children.push({
                "object": "block",
                "type": "image",
                "image": {
                    "type": "external",
                    "external": { "url": imgUrl }
                }
            });
        });

        let cover = null;
        if (parsedData.images.length > 0) {
            cover = { "type": "external", "external": { "url": parsedData.images[0] } };
        }

        const payload = {
            "parent": { "database_id": notionConfig.databaseId },
            "properties": properties,
            "children": children,
            ...(cover && { "cover": cover })
        };

        const proxyUrl = `https://corsproxy.io/?${encodeURIComponent('https://api.notion.com/v1/pages')}`;
        
        const response = await fetch(proxyUrl, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${notionConfig.token}`,
                'Content-Type': 'application/json',
                'Notion-Version': '2022-06-28'
            },
            body: JSON.stringify(payload)
        });

        if (response.ok) {
            const resData = await response.json();
            showNotify('成功写入 Notion 数据库！🎉');
            console.log('Notion Response:', resData);
        } else {
            const errText = await response.text();
            console.error('Notion Error:', errText);
            
            // 智能错误提示
            if (errText.includes('property that exists') || response.status === 400) {
                 throw new Error(`列名不匹配！请检查 Notion 数据库的列名是否与配置中的一致。Notion 返回: ${errText}`);
            }
            throw new Error(`写入失败: ${response.status} ${response.statusText}`);
        }

    } catch (error: any) {
        console.error("Save to Notion Error:", error);
        alert(`❌ 写入错误\n\n${error.message}\n\n建议：请在“Notion 配置”中展开“高级：字段映射”，确保所有列名与你数据库中的完全一致。`);
    } finally {
        setIsSaving(false);
    }
  };

  const handleDownloadCSV = () => {
    const escapeCsv = (str: string) => {
      if (!str) return '';
      let result = str.replace(/"/g, '""'); 
      if (result.search(/("|,|\n)/g) >= 0) {
        result = `"${result}"`;
      }
      return result;
    };
    const row = [
      escapeCsv(parsedData.title),
      escapeCsv(parsedData.content),
      escapeCsv(parsedData.author),
      escapeCsv(parsedData.url),
      escapeCsv(parsedData.tags.join(',')),
      escapeCsv(parsedData.date)
    ];
    const csvContent = "\uFEFF" + [NOTION_HEADERS.join(','), row.join(',')].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    if (link.download !== undefined) {
      const url = URL.createObjectURL(blob);
      link.setAttribute('href', url);
      link.setAttribute('download', `xhs_export_${Date.now()}.csv`);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    }
    showNotify('CSV 已下载');
  };

  const handleCopyMarkdown = () => {
    const md = `
# ${parsedData.title}

> ${parsedData.date} | ${parsedData.author}

${parsedData.images.map(img => `![](${img})`).join('\n')}

${parsedData.content}

[原文链接](${parsedData.url})
    `.trim();
    
    const textArea = document.createElement("textarea");
    textArea.value = md;
    textArea.style.position = "fixed";
    textArea.style.left = "-9999px";
    textArea.style.top = "0";
    document.body.appendChild(textArea);
    textArea.focus();
    textArea.select();
    try {
        const successful = document.execCommand('copy');
        if (successful) showNotify('Markdown 已复制');
        else showNotify('复制失败');
    } catch (err) {
        showNotify('复制出错');
    }
    document.body.removeChild(textArea);
  };

  const heroStats = [
    { label: '标题长度', value: parsedData.title ? `${parsedData.title.length} 字` : '0 字' },
    { label: '标签数量', value: `${parsedData.tags.length} 个` },
    { label: '媒体资源', value: `${parsedData.images.length + (parsedData.video ? 1 : 0)} 项` },
    { label: '正文字数', value: `${parsedData.content.length} 字` },
  ];

  return (
    <div className="min-h-screen bg-[#fff7f5] text-slate-800 font-sans pb-28 md:pb-16">
      <section className="relative overflow-hidden bg-gradient-to-br from-rose-600 via-red-500 to-red-600 text-white">
        <div className="absolute inset-0 opacity-40 pointer-events-none bg-[radial-gradient(circle_at_top,_rgba(255,255,255,0.45),_rgba(244,63,94,0))]" />
        <div className="relative max-w-6xl mx-auto px-4 sm:px-6 py-10 md:py-12 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-6">
            <div className="flex items-start gap-4">
              <div className="bg-red-500/90 p-3 rounded-2xl shadow-xl shadow-red-900/40">
                <BookOpen size={28} />
              </div>
              <div>
                <p className="text-xs uppercase tracking-[0.3em] text-white/60 mb-2">Notion Booster</p>
                <h1 className="text-3xl md:text-4xl font-semibold leading-tight">小红书转 Notion 助手</h1>
                <p className="text-white/70 mt-2 text-sm md:text-base">
                  一键解析图文与视频，自动生成数据库字段、媒体资源与 Markdown 内容。
                </p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => setShowConfig(!showConfig)}
                className={`flex items-center gap-2 px-5 py-2.5 rounded-2xl text-sm md:text-base font-semibold transition-all border border-white/20 ${
                  showConfig ? 'bg-white text-slate-900 shadow-lg ring-1 ring-white/40' : 'bg-white/10 text-white hover:bg-white/20'
                }`}
              >
                <Settings size={16} />
                Notion 配置
              </button>
              <button
                onClick={() => {
                  setParsedData({ title: '', content: '', author: '', url: '', tags: [], images: [], video: '', date: new Date().toISOString().split('T')[0] });
                  setRawInput('');
                  setDebugInfo(null);
                }}
                className="text-sm md:text-base px-5 py-2.5 rounded-2xl border border-white/10 hover:border-white/40 transition-colors text-white/80 hover:text-white font-medium"
              >
                清空页面
              </button>
            </div>
          </div>
          <div className={`${isMobile ? 'flex gap-3 overflow-x-auto pb-2 snap-x snap-mandatory' : 'grid grid-cols-2 md:grid-cols-4 gap-3'}`}>
            {heroStats.map((stat) => (
              <div
                key={stat.label}
                className={`bg-white/15 backdrop-blur rounded-2xl border border-white/20 px-4 py-3 shadow-lg shadow-rose-900/10 ${isMobile ? 'min-w-[150px] snap-center' : ''}`}
              >
                <p className="text-xs uppercase tracking-wider text-white/60">{stat.label}</p>
                <p className="text-xl font-semibold mt-1">{stat.value}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 -mt-10 pb-12 space-y-6 relative z-10">
        {/* Config Panel */}
        {showConfig && (
          <div className="bg-white rounded-2xl shadow-xl border border-rose-100 p-4 sm:p-6 animate-fade-in-down">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-rose-600 flex items-center gap-2">
                <Database size={18} className="text-rose-500" /> Notion API 设置
              </h3>
              <span className="text-xs text-rose-400 bg-rose-50 px-2 py-1 rounded-full border border-rose-100">本地保存</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
              <div>
                <label className="block text-xs font-medium text-rose-500 mb-1">Internal Integration Token</label>
                <div className="relative">
                  <Key size={14} className="absolute left-3 top-2.5 text-rose-400" />
                  <input
                    type="password"
                    value={notionConfig.token}
                    onChange={(e) => setNotionConfig({ ...notionConfig, token: e.target.value })}
                    className="w-full border border-rose-100 rounded-2xl pl-9 pr-3 py-2.5 text-sm focus:border-rose-400 outline-none font-mono bg-white/80"
                    placeholder="secret_xxxxxxxx..."
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-rose-500 mb-1">Database ID</label>
                <input
                  type="text"
                  value={notionConfig.databaseId}
                  onChange={(e) => setNotionConfig({ ...notionConfig, databaseId: e.target.value })}
                  className="w-full border border-rose-100 rounded-2xl px-3 py-2.5 text-sm focus:border-rose-400 outline-none font-mono bg-white/80"
                  placeholder="32位 ID (从 URL 复制)"
                />
              </div>
            </div>

            {/* Advanced Mapping Section */}
            <div className="border-t border-slate-100 pt-4">
              <button
                onClick={() => setShowMapping(!showMapping)}
                className="flex items-center gap-2 text-sm text-slate-600 hover:text-blue-600 font-medium mb-3"
              >
                {showMapping ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                高级：字段映射 (Field Mapping)
              </button>

              {showMapping && (
                <div className="bg-rose-50/70 p-4 rounded-2xl grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                  <div className="col-span-2 md:col-span-3 text-xs text-rose-400 mb-2">请输入您 Notion 数据库中实际的列名 (留空则不写入该字段)</div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1 font-semibold">标题列名 (Title)</label>
                    <input type="text" value={notionConfig.mapTitle} onChange={(e) => setNotionConfig({ ...notionConfig, mapTitle: e.target.value })} className="w-full border border-rose-100 rounded-xl px-2 py-1.5 bg-white" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">作者列名 (Text)</label>
                    <input type="text" value={notionConfig.mapAuthor} onChange={(e) => setNotionConfig({ ...notionConfig, mapAuthor: e.target.value })} className="w-full border rounded px-2 py-1" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">链接列名 (URL)</label>
                    <input type="text" value={notionConfig.mapUrl} onChange={(e) => setNotionConfig({ ...notionConfig, mapUrl: e.target.value })} className="w-full border rounded px-2 py-1" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">标签列名 (Multi-select)</label>
                    <input type="text" value={notionConfig.mapTags} onChange={(e) => setNotionConfig({ ...notionConfig, mapTags: e.target.value })} className="w-full border rounded px-2 py-1" />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">日期列名 (Date)</label>
                    <input type="text" value={notionConfig.mapDate} onChange={(e) => setNotionConfig({ ...notionConfig, mapDate: e.target.value })} className="w-full border rounded px-2 py-1" />
                  </div>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap gap-3 items-center justify-between">
              <p className="text-[11px] text-rose-400">*Token 仅存储在浏览器 LocalStorage，本地可见可控。</p>
              <button onClick={saveConfig} className="bg-rose-500 text-white px-5 py-2.5 rounded-xl text-sm font-semibold hover:bg-rose-600 transition-colors flex items-center gap-2 shadow shadow-rose-400/40">
                <Save size={14} /> 保存配置
              </button>
            </div>
          </div>
        )}

        {/* Main Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 lg:gap-6 items-start">
          
          {/* Left Column: Input (1/3 width) */}
          <div className="lg:col-span-1 bg-white rounded-2xl shadow-xl border border-rose-100 p-4 sm:p-6 flex flex-col h-full">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2 text-rose-600">
              <Type size={18} className="text-rose-500" />
              1. 来源
            </h2>
            <div className="relative flex-1 mb-4">
              <textarea
                className="w-full h-full bg-rose-50/70 border border-rose-100 rounded-2xl p-4 text-sm focus:ring-2 focus:ring-rose-200 focus:border-rose-500 outline-none resize-none transition-all"
                placeholder="粘贴小红书链接或分享文本，支持自动识别 URL / 标签"
                value={rawInput}
                onChange={(e) => setRawInput(e.target.value)}
                style={{ minHeight: '150px' }}
              />
              <div className="absolute bottom-3 right-4 text-[11px] text-rose-400">{rawInput.length} 字符</div>
            </div>

            <button
              onClick={parseInput}
              disabled={!rawInput || isParsing}
              className={`w-full py-4 rounded-2xl font-semibold text-base flex items-center justify-center gap-2 transition-all ${
                rawInput && !isParsing ? 'bg-rose-500 hover:bg-rose-600 text-white shadow-lg shadow-rose-400/40' : 'bg-rose-100 text-rose-300 cursor-not-allowed'
              }`}
            >
              {isParsing ? <Loader2 size={18} className="animate-spin" /> : <ArrowRight size={18} />}
              {isParsing ? '解析中...' : '智能解析'}
            </button>
          </div>

          {/* Right Column: Preview & Edit (2/3 width) */}
          <div className="lg:col-span-2 bg-white rounded-2xl shadow-xl border border-rose-100 p-4 sm:p-6 flex flex-col h-full">
            <h2 className="text-lg font-semibold mb-4 flex items-center gap-2 text-rose-600">
              <Settings size={18} className="text-rose-500" />
              2. 预览与入库
            </h2>
            
            <div
              className="space-y-4 flex-1 overflow-y-auto pr-1 sm:pr-2 scrollbar-thin scrollbar-thumb-slate-200"
              style={{ maxHeight: isMobile ? 'unset' : '600px' }}
            >
              
              {/* Title & Author Row */}
              <div className="grid grid-cols-3 gap-4">
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-rose-500 mb-1">标题</label>
                    <input 
                      type="text" 
                      value={parsedData.title}
                      onChange={(e) => setParsedData({...parsedData, title: e.target.value})}
                      className="w-full border border-rose-100 rounded-xl px-3 py-2 text-sm focus:border-rose-400 outline-none font-bold bg-rose-50/40"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-rose-500 mb-1">作者</label>
                    <input 
                        type="text" 
                        value={parsedData.author}
                        onChange={(e) => setParsedData({...parsedData, author: e.target.value})}
                        className="w-full border border-rose-100 rounded-xl px-3 py-2 text-sm focus:border-rose-400 outline-none bg-white"
                    />
                  </div>
              </div>

              {/* Tags & Date Row */}
              <div className="grid grid-cols-3 gap-4">
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-500 mb-1">标签</label>
                    <div className="flex flex-wrap gap-2">
                        {parsedData.tags.map((tag, idx) => (
                            <span key={idx} className="bg-red-50 text-red-600 px-2 py-1 rounded text-xs border border-red-100 flex items-center gap-1">
                                #{tag}
                                <X size={10} className="cursor-pointer hover:text-red-800" onClick={() => {
                                    const newTags = [...parsedData.tags];
                                    newTags.splice(idx, 1);
                                    setParsedData({...parsedData, tags: newTags});
                                }}/>
                            </span>
                        ))}
                        <button onClick={() => {const t=prompt('Tag:'); if(t) setParsedData({...parsedData, tags:[...parsedData.tags, t]})}} className="bg-slate-100 px-2 py-1 rounded text-xs"><Plus size={10}/></button>
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-rose-500 mb-1">日期</label>
                    <input 
                        type="date" 
                        value={parsedData.date}
                        onChange={(e) => setParsedData({...parsedData, date: e.target.value})}
                        className="w-full border border-rose-100 rounded-xl px-3 py-2 text-sm focus:border-rose-400 outline-none bg-white"
                    />
                  </div>
              </div>

              {/* Media Preview Section */}
              {(parsedData.images.length > 0 || parsedData.video) && (
                <div className="border border-rose-100 rounded-2xl p-3 bg-rose-50/60">
                    <label className="block text-xs font-medium text-rose-500 mb-2 flex items-center gap-2">
                        多媒体资源 
                        <span className="bg-white text-rose-500 px-1.5 rounded-full text-[10px] shadow">{parsedData.images.length} 图</span>
                        {parsedData.video && <span className="bg-rose-100 text-rose-600 px-1.5 rounded-full text-[10px]">视频</span>}
                    </label>
                    
                    <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-thin">
                        {parsedData.video && (
                            <div className="relative shrink-0 w-24 h-24 bg-black rounded-lg flex items-center justify-center overflow-hidden group">
                                <Video className="text-white/50 group-hover:text-white" />
                                <span className="absolute bottom-1 right-1 text-[8px] text-white bg-black/50 px-1 rounded">Video</span>
                            </div>
                        )}
                        {parsedData.images.map((img, idx) => (
                            <div key={idx} className="relative shrink-0 w-24 h-24 rounded-2xl overflow-hidden border border-rose-100 bg-white group shadow-sm">
                                <img src={img} alt="" className="w-full h-full object-cover" />
                                <div className="absolute inset-0 bg-black/0 group-hover:bg-black/10 transition-colors" />
                                <div className="absolute top-1 right-1 bg-black/50 text-white text-[9px] px-1 rounded opacity-0 group-hover:opacity-100 transition-opacity">
                                    {idx + 1}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
              )}

              {/* Content Input */}
              <div>
                <label className="block text-xs font-medium text-slate-500 mb-1">正文</label>
                <textarea 
                  value={parsedData.content}
                  onChange={(e) => setParsedData({...parsedData, content: e.target.value})}
                  className="w-full border border-slate-200 rounded px-3 py-2 text-sm focus:border-red-400 outline-none h-32 resize-none"
                />
              </div>

            </div>

            {/* Actions */}
            <div className="mt-6 grid grid-cols-2 md:grid-cols-4 gap-3">
              <button 
                onClick={handleCopyMarkdown}
                className="col-span-1 flex items-center justify-center gap-2 px-4 py-3 bg-white border border-rose-100 text-rose-600 rounded-2xl hover:bg-rose-50 transition-colors text-sm font-semibold"
              >
                <Copy size={16} /> MD
              </button>
              <button 
                onClick={handleDownloadCSV}
                className="col-span-1 flex items-center justify-center gap-2 px-4 py-3 bg-white border border-rose-100 text-rose-600 rounded-2xl hover:bg-rose-50 transition-colors text-sm font-semibold"
              >
                <Download size={16} /> CSV
              </button>
              <button 
                onClick={saveToNotion}
                disabled={isSaving}
                className={`col-span-2 flex items-center justify-center gap-2 px-4 py-3 text-white rounded-2xl transition-colors text-sm font-semibold shadow-lg ${
                    !notionConfig.token 
                    ? 'bg-rose-100 text-rose-300 cursor-not-allowed' 
                    : isSaving 
                        ? 'bg-rose-800 cursor-wait' 
                        : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                {isSaving ? <Loader2 size={16} className="animate-spin"/> : <Save size={16} />}
                {isSaving ? '写入中...' : '写入 Notion'}
              </button>
            </div>
            
            {!notionConfig.token && (
                <p className="text-[10px] text-red-400 mt-2 text-center">
                    *请先点击右上角“Notion 配置”并填写信息才能使用写入功能。
                </p>
            )}
          </div>
        </div>
        
        {/* Debug Info Section */}
        {debugInfo && (
          <div className="mt-8 bg-white rounded-2xl border border-rose-100 overflow-hidden shadow-lg">
            <button
              onClick={() => setShowDebug(!showDebug)}
              className="w-full px-6 py-4 flex items-center justify-between bg-rose-50/70 hover:bg-rose-50 transition-colors"
            >
              <span className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                <Code size={16} />
                调试信息
                <span className="text-xs font-normal text-slate-500 ml-2">({debugInfo.source})</span>
              </span>
              {showDebug ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>

            {showDebug && (
              <div className="p-6 text-xs font-mono text-slate-700 bg-white">
                {debugInfo.rawJson ? <pre className="whitespace-pre-wrap">{JSON.stringify(debugInfo.rawJson, null, 2)}</pre> : <p>{debugInfo.error || 'No JSON data extracted.'}</p>}
              </div>
            )}
          </div>
        )}

      </div>
      
      {/* Toast Notification */}
      {notification && (
        <div className="fixed bottom-8 left-1/2 transform -translate-x-1/2 bg-slate-900 text-white px-6 py-3 rounded-full shadow-lg text-sm animate-fade-in-up flex items-center gap-2 z-50">
          <div className="w-2 h-2 bg-green-400 rounded-full"></div>
          {notification}
        </div>
      )}

      {isMobile && (
        <div className="fixed bottom-0 left-0 right-0 bg-white/95 backdrop-blur border-t border-rose-100 shadow-2xl p-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-center z-40">
          <button
            onClick={parseInput}
            disabled={!rawInput || isParsing}
            className={`w-full py-3.5 rounded-2xl text-base font-semibold flex items-center justify-center gap-2 transition-all ${
              rawInput && !isParsing ? 'bg-red-500 hover:bg-red-600 text-white shadow-md shadow-red-500/30' : 'bg-slate-200 text-slate-400 cursor-not-allowed'
            }`}
          >
            {isParsing ? <Loader2 size={18} className="animate-spin" /> : <ArrowRight size={18} />}
            {isParsing ? '解析中...' : '智能解析'}
          </button>
          <button
            onClick={saveToNotion}
            disabled={!notionConfig.token || isSaving}
            className={`w-full py-3.5 rounded-2xl text-base font-semibold flex items-center justify-center gap-2 transition-all ${
              !notionConfig.token
                ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
                : isSaving
                  ? 'bg-slate-800 text-white cursor-wait'
                  : 'bg-slate-900 hover:bg-slate-800 text-white shadow-md'
            }`}
          >
            {isSaving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            {isSaving ? '写入中...' : '写入 Notion'}
          </button>
        </div>
      )}
    </div>
  );
};

export default App;