import { useState, useEffect } from 'react';
import { BookOpen, Copy, Download, Settings, Loader2, ChevronDown, ChevronUp, Save, Database, Smartphone, X, Plus, CheckCircle, Terminal, User, Zap, FileText } from 'lucide-react';

// === 类型定义 ===
interface ParsedDataType {
  title: string;
  content: string;
  author: string;
  url: string;
  tags: string[];
  date: string;
  images: string[];
  video: string;
}

interface NotionConfigType {
  token: string;
  databaseId: string;
  mapTitle: string;
  mapAuthor: string;
  mapUrl: string;
  mapTags: string;
  mapDate: string;
  mapFiles: string;
  useNativeUpload: boolean;
}

const App = () => {
  // === 辅助函数 ===
  const getTodayDate = () => {
    return new Date().toISOString().split('T')[0]; // YYYY-MM-DD
  };

  // === 状态管理 ===
  const [rawInput, setRawInput] = useState('');
  // 状态合并：status 'idle' | 'parsing' | 'saving' | 'success' | 'error'
  const [processStatus, setProcessStatus] = useState<'idle' | 'parsing' | 'saving'>('idle');
  
  const [showDebug, setShowDebug] = useState(false);
  const [showConfig, setShowConfig] = useState(true); 
  const [showMapping, setShowMapping] = useState(false);
  
  const [notionConfig, setNotionConfig] = useState<NotionConfigType>({
    token: '',
    databaseId: '',
    mapTitle: 'Name',
    mapAuthor: 'Author',
    mapUrl: 'URL',
    mapTags: 'Tags',
    mapDate: 'Date',
    mapFiles: 'Files',
    useNativeUpload: false 
  });

  const [parsedData, setParsedData] = useState<ParsedDataType>({
    title: '',
    content: '',
    author: '',
    url: '',
    tags: [],
    date: getTodayDate(),
    images: [],
    video: '',
  });

  const [debugInfo, setDebugInfo] = useState<{
    source: string;
    logs: string[]; 
    rawJson?: any;
    error?: string;
  } | null>(null);

  const [notification, setNotification] = useState('');

  // === 日志系统 ===
  const addLog = (msg: string, isError = false, prefix = '[System]') => {
    const time = new Date().toLocaleTimeString();
    const logLine = `[${time}] ${prefix} ${isError ? '❌ ' : ''}${msg}`;
    
    if (isError) console.error(logLine);
    else console.log(logLine);
    
    setDebugInfo(prev => ({
        source: 'Process',
        rawJson: prev?.rawJson,
        error: isError ? msg : undefined,
        logs: [...(prev?.logs || []), logLine]
    }));
  };

  const showNotify = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(''), 3000);
  };

  // === 初始化 ===
  useEffect(() => {
    const loadConfig = (key: string, defaultVal: any = '') => localStorage.getItem(key) || defaultVal;
    
    setNotionConfig(prev => ({
        ...prev,
        token: loadConfig('xhs_notion_token'),
        databaseId: loadConfig('xhs_notion_db_id'),
        mapTitle: loadConfig('xhs_map_title', 'Name'),
        mapAuthor: loadConfig('xhs_map_author', 'Author'),
        mapUrl: loadConfig('xhs_map_url', 'URL'),
        mapTags: loadConfig('xhs_map_tags', 'Tags'),
        mapDate: loadConfig('xhs_map_date', 'Date'),
        mapFiles: loadConfig('xhs_map_files', 'Files'),
        useNativeUpload: loadConfig('xhs_native_upload') === 'true'
    }));

    if (localStorage.getItem('xhs_notion_token')) setShowConfig(false);

    if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const sharedUrl = params.get('url') || params.get('text');
        if (sharedUrl) {
            setRawInput(decodeURIComponent(sharedUrl));
            showNotify('已填入链接，可点击“一键保存”');
        }
    }
  }, []);

  const saveConfig = () => {
    Object.entries(notionConfig).forEach(([key, val]) => {
        localStorage.setItem(key.replace('notionConfig', 'xhs_notion').replace('map', 'xhs_map').replace('useNative', 'xhs_native_'), String(val));
    });
    // Manual mapping for keys that don't follow simple rule above
    localStorage.setItem('xhs_notion_token', notionConfig.token);
    localStorage.setItem('xhs_notion_db_id', notionConfig.databaseId);
    localStorage.setItem('xhs_native_upload', String(notionConfig.useNativeUpload));
    
    // Explicitly save maps
    localStorage.setItem('xhs_map_title', notionConfig.mapTitle);
    localStorage.setItem('xhs_map_author', notionConfig.mapAuthor);
    localStorage.setItem('xhs_map_url', notionConfig.mapUrl);
    localStorage.setItem('xhs_map_tags', notionConfig.mapTags);
    localStorage.setItem('xhs_map_date', notionConfig.mapDate);
    localStorage.setItem('xhs_map_files', notionConfig.mapFiles);

    showNotify('配置已保存');
    setShowConfig(false);
  };

  // =========================================================
  // 业务逻辑层：解析 (Parsing Logic)
  // =========================================================

  const fetchUrlMetadata = async (targetUrl: string) => {
    addLog(`正在抓取 URL: ${targetUrl}`, false, '[parse]');
    try {
      // 尝试多个代理
      let htmlContent = '';
      try {
        const proxyUrl = `https://api.allorigins.win/get?url=${encodeURIComponent(targetUrl)}`;
        const res = await fetch(proxyUrl);
        if(res.ok) htmlContent = (await res.json()).contents;
      } catch(e) {
        addLog('Primary proxy failed, trying backup...', false, '[parse]');
        const backupUrl = `https://corsproxy.io/?${encodeURIComponent(targetUrl)}`;
        const res = await fetch(backupUrl);
        if(res.ok) htmlContent = await res.text();
      }

      if (!htmlContent) throw new Error("无法获取网页内容");

      const parser = new DOMParser();
      const doc = parser.parseFromString(htmlContent, 'text/html');
      const scripts = doc.querySelectorAll('script');
      
      let result: Partial<ParsedDataType> = {};

      // 尝试 JSON 提取
      for (let i = 0; i < scripts.length; i++) {
          const content = scripts[i].textContent || '';
          if (content.includes('__INITIAL_STATE__') || content.includes('window.__INITIAL_SSR_STATE__')) {
             try {
                 let jsonStr = content.replace(/window\.__INITIAL_STATE__\s*=\s*/, '')
                                      .replace(/window\.__INITIAL_SSR_STATE__\s*=\s*/, '')
                                      .replace(/undefined/g, 'null');
                 const lastBrace = jsonStr.lastIndexOf('}');
                 if (lastBrace !== -1) jsonStr = jsonStr.substring(0, lastBrace + 1);
                 
                 const jsonData = JSON.parse(jsonStr);
                 // 简单查找逻辑
                 const findNote = (obj: any): any => {
                    if(!obj || typeof obj !== 'object') return null;
                    if(obj.title && obj.desc && obj.user) return obj;
                    if(obj.note && obj.note.title) return obj.note;
                    for(let k in obj) {
                        const found = findNote(obj[k]);
                        if(found) return found;
                    }
                    return null;
                 };
                 
                 const noteObj = jsonData?.note?.note || jsonData?.noteData?.data?.noteItem || findNote(jsonData);
                 
                 if (noteObj) {
                     result.title = noteObj.title;
                     result.content = noteObj.desc; // 保留正文中的标签
                     result.author = noteObj.user?.nickname || noteObj.user?.name;
                     if (noteObj.tagList) result.tags = noteObj.tagList.map((t:any) => t.name);
                     if (noteObj.imageList) result.images = noteObj.imageList.map((img:any) => img.urlDefault || img.url).filter(Boolean);
                     if (noteObj.video) result.video = noteObj.video?.media?.stream?.h264?.[0]?.masterUrl || noteObj.video?.consumer?.originVideoKey;
                     
                     addLog('成功提取 JSON 数据', false, '[parse]');
                     // 更新调试面板的 JSON 视图
                     setDebugInfo(prev => ({ ...prev, rawJson: noteObj } as any));
                     return result;
                 }
             } catch(e) { console.warn('JSON Parse Error', e); }
          }
      }

      // 兜底 Meta 提取
      addLog('JSON提取失败，使用 Meta 兜底', false, '[parse]');
      result.title = doc.querySelector('meta[property="og:title"]')?.getAttribute('content') || doc.title;
      result.content = doc.querySelector('meta[property="og:description"]')?.getAttribute('content') || '';
      return result;

    } catch (error: any) {
        addLog(`解析失败: ${error.message}`, true, '[parse]');
        return null;
    }
  };

  /**
   * 核心解析函数：输入文本 -> 输出数据对象
   */
  const executeParse = async (input: string): Promise<ParsedDataType> => {
    if (!input.trim()) throw new Error("输入内容为空");
    
    let text = input;
    let url = '';
    const urlMatch = text.match(/(http[s]?:\/\/[^\s，。]+)/);
    if (urlMatch) {
        url = urlMatch[0];
        text = text.replace(url, '');
    }

    // 基础数据
    let data: ParsedDataType = {
        title: '未命名笔记',
        content: text.trim(),
        author: '未知作者',
        url: url,
        tags: [],
        date: getTodayDate(), // 默认今天
        images: [],
        video: ''
    };

    // 本地标签提取
    const tagMatch = data.content.match(/([#＃][^\s#＃，。]+)/g);
    if (tagMatch) {
        data.tags = tagMatch.map(t => t.replace(/[#＃]/, ''));
    }
    
    // 简单标题提取 (如果还没联网解析)
    const lines = data.content.split('\n').filter(l=>l.trim());
    if(lines.length > 0) {
        const bracket = lines[0].match(/【(.*?)】/);
        if(bracket) data.title = bracket[1];
        else if(lines[0].length < 20) data.title = lines[0];
    }

    // 联网解析
    if (url) {
        const metadata = await fetchUrlMetadata(url);
        if (metadata) {
            data.title = metadata.title || data.title;
            data.title = data.title.replace(' - 小红书', '').replace(' - Red', '');
            
            if (metadata.content && metadata.content.length > data.content.length) {
                data.content = metadata.content;
            }
            data.author = metadata.author || data.author;
            if (metadata.tags && metadata.tags.length > 0) {
                data.tags = Array.from(new Set([...data.tags, ...metadata.tags]));
            }
            if (metadata.images && metadata.images.length > 0) data.images = metadata.images;
            if (metadata.video) data.video = metadata.video;
        }
    }
    
    return data;
  };

  // =========================================================
  // 业务逻辑层：上传 (Upload Logic)
  // =========================================================

  const downloadImageToLocal = async (imageUrl: string, index: number) => {
      addLog(`下载图片 ${index + 1}...`, false, '[nativeUpload]');
      
      const fetchBlob = async (p: string) => {
          const r = await fetch(p);
          if(!r.ok) throw new Error(r.statusText);
          return await r.blob();
      };

      let blob: Blob | null = null;
      try { 
          blob = await fetchBlob(`https://corsproxy.io/?${encodeURIComponent(imageUrl)}`); 
      } catch(e) {
          try { 
              blob = await fetchBlob(`https://api.allorigins.win/raw?url=${encodeURIComponent(imageUrl)}`); 
          } catch(e2) {
              throw new Error(`下载失败: 无法获取图片数据`);
          }
      }

      if (!blob) throw new Error("图片数据为空");
      
      // 校验 Blob 有效性
      if (blob.size < 100 || (blob.type && blob.type.includes('text/html'))) {
          throw new Error(`下载内容无效 (Size: ${blob.size}, Type: ${blob.type})，可能是防盗链拦截`);
      }

      return blob;
  };

  const uploadToNotionS3 = async (token: string, blob: Blob, name: string) => {
      addLog(`[nativeUpload:init] 申请上传权限...`, false);
      
      // 1. Init
      const initUrl = `https://corsproxy.io/?${encodeURIComponent('https://api.notion.com/v1/file_uploads')}`;
      const initRes = await fetch(initUrl, {
          method: 'POST',
          headers: { 
              'Authorization': `Bearer ${token}`, 
              'Content-Type': 'application/json',
              'Notion-Version': '2025-09-03' 
          },
          body: JSON.stringify({
              filename: name,
              content_type: blob.type || 'image/jpeg',
              file_size: blob.size,
              mode: "single_part"
          })
      });
      
      if(!initRes.ok) {
          const txt = await initRes.text();
          addLog(`[nativeUpload:init] API Error: ${initRes.status} - ${txt}`, true);
          throw new Error(`Init Failed: ${initRes.status}`);
      }
      
      const initData = await initRes.json();
      // 打印完整响应以供调试
      console.log("[nativeUpload:init] Response:", initData);

      // 健壮的字段读取
      const fileId = initData.id || initData.file_upload?.id || initData.file_id;
      const signedUrl = initData.upload_url || initData.url || initData.signed_put_url || initData.signed_url || initData.file_upload?.upload_url;

      if(!fileId || !signedUrl) {
          throw new Error(`Init response missing fields. Keys: ${Object.keys(initData).join(', ')}`);
      }

      // 2. Upload (Method handling)
      addLog(`[nativeUpload:put] 执行物理上传...`, false);
      
      const isInternal = signedUrl.includes('api.notion.com');
      const method = isInternal ? 'POST' : 'PUT';
      const headers: any = {};
      let body: any = blob;

      if (method === 'POST') {
          const fd = new FormData();
          fd.append("file", blob, name);
          body = fd;
          headers['Authorization'] = `Bearer ${token}`;
          headers['Notion-Version'] = '2025-09-03';
      } else {
          headers['Content-Type'] = blob.type || 'image/jpeg';
      }

      // 尝试直连
      try {
          const upRes = await fetch(signedUrl, { method, headers, body });
          if(!upRes.ok) throw new Error(`Direct ${method} failed: ${upRes.status}`);
      } catch (e) {
          // 代理重试
          if (isInternal || String(e).includes('Failed to fetch')) {
              const proxySigned = `https://corsproxy.io/?${encodeURIComponent(signedUrl)}`;
              const retryRes = await fetch(proxySigned, { method, headers, body });
              if(!retryRes.ok) throw new Error(`Proxy ${method} failed`);
          } else {
              throw e;
          }
      }

      return fileId;
  };

  /**
   * 核心写入函数：接收数据 -> 写入 Notion
   */
  const executeSave = async (dataToSave: ParsedDataType) => {
      const { token, databaseId, useNativeUpload } = notionConfig;
      
      // 1. 校验
      if (!token || !databaseId) throw new Error("请先配置 Notion Token 和 Database ID");
      const safeToken = token.trim();
      if (/[^\x00-\x7F]/.test(safeToken)) throw new Error("Token 包含非法字符");

      // 2. 图片处理
      let finalImages: { type: 'url' | 'file', val: string, name?: string }[] = [];
      
      if (useNativeUpload) {
          addLog("开始原生图片上传流程...", false, '[nativeUpload]');
          // 串行处理防止并发过高
          for (let i = 0; i < dataToSave.images.slice(0, 10).length; i++) {
              const url = dataToSave.images[i];
              try {
                  const blob = await downloadImageToLocal(url, i);
                  const fileId = await uploadToNotionS3(safeToken, blob, `img_${i}.jpg`);
                  finalImages.push({ type: 'file', val: fileId, name: `img_${i}.jpg` });
                  addLog(`图片 ${i+1} 上传成功`, false, '[nativeUpload]');
              } catch (e: any) {
                  addLog(`图片 ${i+1} 上传失败: ${e.message}，降级为外链`, true, '[nativeUpload]');
                  finalImages.push({ type: 'url', val: url });
              }
          }
      } else {
          finalImages = dataToSave.images.map(url => ({ type: 'url', val: url }));
      }

      // 3. 构造 Payload
      addLog("正在构造页面数据...", false, '[buildPagePayload]');
      
      const properties: any = {
          [notionConfig.mapTitle]: { "title": [{ "text": { "content": dataToSave.title } }] }
      };
      if(notionConfig.mapUrl) properties[notionConfig.mapUrl] = { "url": dataToSave.url };
      if(notionConfig.mapAuthor) properties[notionConfig.mapAuthor] = { "rich_text": [{ "text": { "content": dataToSave.author } }] };
      if(notionConfig.mapTags && dataToSave.tags.length) properties[notionConfig.mapTags] = { "multi_select": dataToSave.tags.map(t => ({ "name": t })) };
      if(notionConfig.mapDate) properties[notionConfig.mapDate] = { "date": { "start": dataToSave.date } };

      // Files 属性
      if (notionConfig.mapFiles && finalImages.length > 0) {
          properties[notionConfig.mapFiles] = {
              "files": finalImages.map(img => (
                  img.type === 'file' 
                  ? { "type": "file_upload", "name": img.name, "file_upload": { "id": img.val } } // 原生
                  : { "type": "external", "name": "Image", "external": { "url": img.val } }     // 外链
              ))
          };
      }

      const children: any[] = [];
      // Content First
      if (dataToSave.content) {
          dataToSave.content.split('\n').filter(p => p.trim()).forEach(p => {
              children.push({ "object": "block", "type": "paragraph", "paragraph": { "rich_text": [{ "type": "text", "text": { "content": p.substring(0, 2000) } }] } });
          });
      }
      // Video
      if (dataToSave.video) children.push({ "object": "block", "type": "video", "video": { "type": "external", "external": { "url": dataToSave.video } } });
      // Images Second
      finalImages.forEach(img => {
          children.push({
              "object": "block",
              "type": "image",
              "image": img.type === 'file' 
                  ? { "type": "file_upload", "file_upload": { "id": img.val } }
                  : { "type": "external", "external": { "url": img.val } }
          });
      });

      // Cover
      let cover = null;
      if (finalImages.length > 0) {
          const first = finalImages[0];
          cover = first.type === 'file' 
              ? { "type": "file_upload", "file_upload": { "id": first.val } }
              : { "type": "external", "external": { "url": first.val } };
      }

      // 4. 创建页面
      addLog("正在创建 Notion 页面...", false, '[createPage]');
      const proxyUrl = `https://corsproxy.io/?${encodeURIComponent('https://api.notion.com/v1/pages')}`;
      const res = await fetch(proxyUrl, {
          method: 'POST',
          headers: {
              'Authorization': `Bearer ${safeToken}`,
              'Content-Type': 'application/json',
              'Notion-Version': '2025-09-03'
          },
          body: JSON.stringify({
              parent: { database_id: databaseId },
              properties,
              children,
              ...(cover && { cover })
          })
      });

      if (!res.ok) {
          const txt = await res.text();
          throw new Error(`Notion API Error: ${txt}`);
      }
      
      addLog("✅ 页面创建成功！", false, '[createPage]');
  };

  // =========================================================
  // 控制层：UI 响应处理 (Handlers)
  // =========================================================

  const handleParseOnly = async () => {
      if (processStatus === 'parsing') return;
      setProcessStatus('parsing');
      // 清空日志
      setDebugInfo(null);
      
      try {
          const data = await executeParse(rawInput);
          setParsedData(data);
          showNotify('解析完成，请检查下方预览');
          setProcessStatus('idle');
      } catch (e: any) {
          showNotify(`解析失败: ${e.message}`);
          setProcessStatus('idle');
      }
  };

  const handleSaveOnly = async () => {
      if (processStatus === 'saving') return;
      if (!parsedData.title) {
          showNotify('请先解析内容');
          return;
      }
      
      setProcessStatus('saving');
      // 这里的日志不清空，接续在解析之后
      
      try {
          await executeSave(parsedData);
          showNotify('🎉 保存成功！');
      } catch (e: any) {
          addLog(`保存失败: ${e.message}`, true, '[save]');
          showNotify('保存失败，请查看日志');
      } finally {
          setProcessStatus('idle');
      }
  };

  // 核心：一键操作
  const handleOneClick = async () => {
      if (processStatus !== 'idle') return;
      
      // 1. 校验配置
      if (!notionConfig.token || !notionConfig.databaseId) {
          setShowConfig(true);
          showNotify('请先配置 Notion Token');
          return;
      }
      if (!rawInput.trim()) {
          showNotify('请先粘贴链接');
          return;
      }

      setProcessStatus('parsing');
      setDebugInfo({ source: 'One-Click Process', logs: ['[开始] 启动一键智能保存...'] });
      setShowDebug(true);

      try {
          // 2. 执行解析
          const data = await executeParse(rawInput);
          setParsedData(data); // 同步更新 UI，让用户看到结果
          
          // 3. 执行保存 (直接传递 data，不依赖 state)
          setProcessStatus('saving');
          await executeSave(data);
          
          showNotify('🎉 全流程执行成功！');
      } catch (e: any) {
          addLog(`流程中断: ${e.message}`, true, '[error]');
          showNotify('❌ 操作失败');
      } finally {
          setProcessStatus('idle');
      }
  };

  // 快捷指令逻辑 (保持不变)
  const handleRunShortcut = () => {
    const json = JSON.stringify({ ...parsedData, databaseId: notionConfig.databaseId });
    const el = document.createElement("textarea");
    el.value = json; el.style.position="fixed"; el.style.left="-9999px";
    document.body.appendChild(el); el.focus(); el.select();
    if(document.execCommand('copy')) {
        showNotify('已复制数据，正在唤起快捷指令...');
        setTimeout(() => window.location.href = 'shortcuts://run-shortcut?name=SaveXhsToNotion&input=clipboard', 500);
    }
    document.body.removeChild(el);
  };

  const handleCopyMarkdown = () => { /* ... existing implementation ... */ };
  const handleDownloadCSV = () => { /* ... existing implementation ... */ };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 font-sans p-4 md:p-8">
      <div className="max-w-5xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-3">
            <div className="bg-red-500 p-2 rounded-lg text-white"><BookOpen size={24} /></div>
            <div><h1 className="text-2xl font-bold text-slate-900">小红书转 Notion 助手</h1><p className="text-slate-500 text-sm">2025 原生上传 (Beta)</p></div>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setShowConfig(!showConfig)} className="flex items-center gap-2 px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm hover:bg-slate-50"><Settings size={16} /> 配置</button>
            <button onClick={() => {setParsedData({title: '', content: '', author: '', url: '', tags: [], images: [], video: '', date: getTodayDate()}); setRawInput(''); setDebugInfo(null);}} className="text-sm text-slate-400 hover:text-red-500 px-3 py-2">清空</button>
          </div>
        </div>

        {/* Config Panel ... (Same as before, using notionConfig state) */}
        {showConfig && (
            <div className="mb-6 bg-white border border-blue-200 rounded-xl p-6 shadow-sm animate-fade-in-down">
                <h3 className="text-lg font-semibold text-slate-800 mb-4 flex items-center gap-2"><Database size={18} className="text-blue-500"/> API 设置</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                    <div><label className="block text-xs font-medium text-slate-500 mb-1">Token</label><input type="password" value={notionConfig.token} onChange={(e)=>setNotionConfig({...notionConfig, token:e.target.value})} className="w-full border border-slate-200 rounded px-3 py-2 text-sm outline-none"/></div>
                    <div><label className="block text-xs font-medium text-slate-500 mb-1">Database ID</label><input type="text" value={notionConfig.databaseId} onChange={(e)=>setNotionConfig({...notionConfig, databaseId:e.target.value})} className="w-full border border-slate-200 rounded px-3 py-2 text-sm outline-none"/></div>
                </div>
                <div className="mb-4 bg-indigo-50 border border-indigo-100 p-4 rounded-lg flex items-start gap-3">
                    <div className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center cursor-pointer ${notionConfig.useNativeUpload ? 'bg-indigo-600 border-indigo-600' : 'bg-white border-slate-300'}`} onClick={() => setNotionConfig({...notionConfig, useNativeUpload: !notionConfig.useNativeUpload})}>
                        {notionConfig.useNativeUpload && <CheckCircle size={12} className="text-white"/>}
                    </div>
                    <div className="cursor-pointer" onClick={() => setNotionConfig({...notionConfig, useNativeUpload: !notionConfig.useNativeUpload})}>
                        <label className="text-sm font-semibold text-indigo-900 cursor-pointer">开启原生文件上传 (2025 Beta)</label>
                        <p className="text-xs text-indigo-700 mt-1">Init &rarr; Upload &rarr; Attach。若失败自动降级为外链。</p>
                    </div>
                </div>
                {/* Field Mapping (simplified view) */}
                <div className="border-t border-slate-100 pt-4">
                     <button onClick={() => setShowMapping(!showMapping)} className="flex items-center gap-2 text-sm text-slate-600 hover:text-blue-600 font-medium mb-3">{showMapping ? <ChevronUp size={14}/> : <ChevronDown size={14}/>} 字段映射</button>
                     {showMapping && (
                        <div className="bg-slate-50 p-4 rounded-lg grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
                            <div><label className="block text-xs text-slate-500 mb-1">标题 (Title)</label><input type="text" value={notionConfig.mapTitle} onChange={(e)=>setNotionConfig({...notionConfig, mapTitle:e.target.value})} className="w-full border rounded px-2 py-1"/></div>
                            <div><label className="block text-xs text-slate-500 mb-1">Files列名 (Files)</label><input type="text" value={notionConfig.mapFiles} onChange={(e)=>setNotionConfig({...notionConfig, mapFiles:e.target.value})} className="w-full border border-blue-200 bg-blue-50 rounded px-2 py-1"/></div>
                            <div><label className="block text-xs text-slate-500 mb-1">作者 (RichText)</label><input type="text" value={notionConfig.mapAuthor} onChange={(e)=>setNotionConfig({...notionConfig, mapAuthor:e.target.value})} className="w-full border rounded px-2 py-1"/></div>
                            <div><label className="block text-xs text-slate-500 mb-1">链接 (URL)</label><input type="text" value={notionConfig.mapUrl} onChange={(e)=>setNotionConfig({...notionConfig, mapUrl:e.target.value})} className="w-full border rounded px-2 py-1"/></div>
                            <div><label className="block text-xs text-slate-500 mb-1">标签 (Select)</label><input type="text" value={notionConfig.mapTags} onChange={(e)=>setNotionConfig({...notionConfig, mapTags:e.target.value})} className="w-full border rounded px-2 py-1"/></div>
                            <div><label className="block text-xs text-slate-500 mb-1">日期 (Date)</label><input type="text" value={notionConfig.mapDate} onChange={(e)=>setNotionConfig({...notionConfig, mapDate:e.target.value})} className="w-full border rounded px-2 py-1"/></div>
                        </div>
                    )}
                </div>
                <div className="mt-4 flex justify-end"><button onClick={saveConfig} className="bg-blue-600 text-white px-4 py-2 rounded-lg text-sm font-medium flex items-center gap-2"><Save size={14}/> 保存配置</button></div>
            </div>
        )}

        {/* Main Content Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            
            {/* Left: Input & Actions */}
            <div className="lg:col-span-1 bg-white rounded-xl shadow-sm border border-slate-200 p-6 flex flex-col h-full">
                <h2 className="text-lg font-semibold mb-4 flex items-center gap-2"><FileText size={18} className="text-slate-400"/> 1. 来源</h2>
                <textarea className="w-full h-full bg-slate-50 border border-slate-200 rounded-lg p-4 text-sm resize-none mb-4" placeholder="粘贴小红书链接..." value={rawInput} onChange={(e)=>setRawInput(e.target.value)} style={{minHeight:'150px'}}/>
                
                <div className="flex flex-col gap-3">
                    {/* 一键按钮 (Primary) */}
                    <button 
                        onClick={handleOneClick}
                        disabled={processStatus !== 'idle'}
                        className={`w-full py-4 text-white rounded-xl font-bold text-lg flex items-center justify-center gap-2 transition-all shadow-md hover:shadow-lg ${
                            processStatus !== 'idle' ? 'bg-slate-800 cursor-wait' : 'bg-gradient-to-r from-red-500 to-orange-500 hover:from-red-600 hover:to-orange-600'
                        }`}
                    >
                        {processStatus === 'idle' && <><Zap size={20} fill="currentColor"/> 一键智能保存</>}
                        {processStatus === 'parsing' && <><Loader2 size={20} className="animate-spin"/> 正在解析...</>}
                        {processStatus === 'saving' && <><Loader2 size={20} className="animate-spin"/> 正在写入 Notion...</>}
                    </button>

                    {/* 分步操作 (Secondary) */}
                    <div className="grid grid-cols-2 gap-2">
                        <button onClick={handleParseOnly} disabled={processStatus !== 'idle' || !rawInput} className="py-2 bg-slate-100 text-slate-600 rounded-lg text-sm font-medium hover:bg-slate-200">仅解析</button>
                        <button onClick={handleSaveOnly} disabled={processStatus !== 'idle' || !parsedData.title} className="py-2 bg-slate-100 text-slate-600 rounded-lg text-sm font-medium hover:bg-slate-200">仅写入</button>
                    </div>
                </div>
            </div>

            {/* Right: Preview */}
            <div className="lg:col-span-2 bg-white rounded-xl shadow-sm border border-slate-200 p-6 flex flex-col h-full">
                <h2 className="text-lg font-semibold mb-4 flex items-center gap-2"><Settings size={18} className="text-slate-400"/> 2. 预览</h2>
                <div className="space-y-4 flex-1 overflow-y-auto pr-2" style={{maxHeight:'600px'}}>
                    {/* Title & Author */}
                    <div className="grid grid-cols-1 gap-4">
                        <input type="text" value={parsedData.title} onChange={(e)=>setParsedData({...parsedData, title:e.target.value})} className="w-full border-b border-slate-200 py-2 text-lg font-bold outline-none" placeholder="标题"/>
                    </div>
                    <div className="grid grid-cols-2 gap-4">
                        <div className="relative"><User size={14} className="absolute left-3 top-2.5 text-slate-400"/><input type="text" value={parsedData.author} onChange={(e)=>setParsedData({...parsedData, author:e.target.value})} className="w-full border border-slate-200 rounded pl-9 pr-3 py-2 text-sm outline-none"/></div>
                        <input type="date" value={parsedData.date} onChange={(e)=>setParsedData({...parsedData, date:e.target.value})} className="w-full border border-slate-200 rounded px-3 py-2 text-sm outline-none"/>
                    </div>
                    {/* Tags */}
                    <div className="flex flex-wrap gap-2">
                        {parsedData.tags.map((t,i)=><span key={i} className="bg-red-50 text-red-600 px-2 py-1 rounded text-xs border border-red-100 flex items-center gap-1">#{t}<X size={10} className="cursor-pointer" onClick={()=>{const n=[...parsedData.tags];n.splice(i,1);setParsedData({...parsedData,tags:n})}}/></span>)}
                        <button onClick={()=>{const t=prompt('Add Tag:');if(t)setParsedData({...parsedData,tags:[...parsedData.tags,t]})}} className="bg-slate-100 px-2 py-1 rounded text-xs"><Plus size={10}/></button>
                    </div>
                    {/* Content & Images */}
                    <textarea value={parsedData.content} onChange={(e)=>setParsedData({...parsedData, content:e.target.value})} className="w-full border border-slate-200 rounded p-3 text-sm h-32 resize-none" placeholder="正文..."/>
                    {parsedData.images.length > 0 && <div className="flex gap-2 overflow-x-auto pb-2">{parsedData.images.map((img, idx) => (<img key={idx} src={img} className="w-16 h-16 rounded object-cover border border-slate-200 shrink-0"/>))}</div>}
                </div>
                
                {/* Bottom Actions */}
                <div className="mt-4 pt-4 border-t border-slate-100 flex justify-between items-center">
                    <button onClick={handleRunShortcut} className="flex items-center gap-1 text-xs text-slate-500 hover:text-blue-600"><Smartphone size={12}/> 快捷指令保存(iOS)</button>
                    <div className="flex gap-3">
                         <button onClick={handleCopyMarkdown} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600"><Copy size={12}/> MD</button>
                         <button onClick={handleDownloadCSV} className="flex items-center gap-1 text-xs text-slate-400 hover:text-slate-600"><Download size={12}/> CSV</button>
                    </div>
                </div>
            </div>
        </div>

        {/* Logs */}
        {debugInfo && (
            <div className="mt-8 bg-slate-900 text-green-400 border border-slate-700 rounded-xl overflow-hidden font-mono text-xs">
                <div className="px-4 py-2 bg-slate-800 border-b border-slate-700 flex justify-between items-center">
                    <span className="flex items-center gap-2"><Terminal size={14}/> 运行日志</span>
                    <button onClick={() => setShowDebug(!showDebug)}>{showDebug ? <ChevronUp size={14}/> : <ChevronDown size={14}/>}</button>
                </div>
                {showDebug && <div className="p-4 h-48 overflow-y-auto">{debugInfo.logs?.map((log, i) => <div key={i} className={`mb-1 ${log.includes('❌')?'text-red-400':''}`}>{log}</div>)}</div>}
            </div>
        )}

        {notification && <div className="fixed bottom-8 left-1/2 -translate-x-1/2 bg-slate-900 text-white px-6 py-3 rounded-full shadow-lg text-sm z-50">{notification}</div>}
      </div>
    </div>
  );
};

export default App;