/**
 * API 服务层 — 基于 WebSocket 通信
 *
 * 所有 API 调用通过 WebSocket 持久连接发送，支持请求-响应与实时推送。
 */

import wsClient from './ws';

async function authenticatedFetch(url, options = {}) {
  let token = '';
  try { token = JSON.parse(localStorage.getItem('mall_user') || '{}').token || ''; } catch { /* noop */ }
  const response = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {}),
    },
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.message || `Request failed with HTTP ${response.status}`);
  return result.data;
}

// ─── 认证 API ─────────────────────────────────────

export const authAPI = {
  login: (account, password) =>
    {
           //处理回调函数逻辑
           return wsClient.send('auth.login', { account, password });
         },

  register: (account, password, name, quoteReference = '', acceptedTerms = false) =>
    {
              //处理回调函数逻辑
              return wsClient.send('auth.register', { account, password, name, quoteReference, acceptedTerms, policyVersion: '2026-09-09' });
            },

  getMe: () =>
    {
           //处理回调函数逻辑
           return wsClient.send('auth.me');
         },

  getBehavior: () => wsClient.send('behavior.context'),
};

// ─── 商品 API ─────────────────────────────────────

export const productAPI = {
  getList: (params = {}) =>
    {
             //处理回调函数逻辑
             return wsClient.send('products.list', params);
           },

  getCategories: () =>
    {
                   //处理回调函数逻辑
                   return wsClient.send('products.categories');
                 },

  getById: (id) =>
    {
             //处理回调函数逻辑
             return wsClient.send('products.get', { id });
           },

  create: (product) =>
    {
            //处理回调函数逻辑
            return wsClient.send('products.create', product);
          },

  update: (id, product) =>
    {
            //处理回调函数逻辑
            return wsClient.send('products.update', { id, ...product });
          },

  delete: (id) =>
    {
            //处理回调函数逻辑
            return wsClient.send('products.delete', { id });
          },
};

// ─── RFQ 选品清单 API ────────────────────────────

export const rfqAssortmentAPI = {
  getList: () =>
    {
             //处理回调函数逻辑
             return wsClient.send('assortment.get');
           },

  add: (productId, quantity = 1) =>
    {
         //处理回调函数逻辑
         return wsClient.send('assortment.add', { productId, quantity });
       },

  updateQuantity: (productId, quantity) =>
    {
                    //处理回调函数逻辑
                    return wsClient.send('assortment.update', { productId, quantity });
                  },

  remove: (productId) =>
    {
            //处理回调函数逻辑
            return wsClient.send('assortment.remove', { productId });
          },

  clear: () =>
    {
           //处理回调函数逻辑
           return wsClient.send('assortment.clear');
         },

};

export const behaviorAPI = {
  track: (eventType, details = {}) => wsClient.send('behavior.track', { eventType, ...details }),
  getContext: () => wsClient.send('behavior.context'),
};

// ─── 询盘 API ────────────────────────────────────

export const quoteAPI = {
  submit: (request) =>
    {
            //处理回调函数逻辑
            return wsClient.send('quote.submit', request);
          },
  getMine: () => authenticatedFetch('/api/quotes/mine'),
  getAdmin: () => authenticatedFetch('/api/quotes/admin'),
  getPayments: () => authenticatedFetch('/api/quotes/admin/payments'),
  formalize: (id, payload) => authenticatedFetch(`/api/quotes/${id}/formalize`, { method: 'POST', body: JSON.stringify(payload) }),
  accept: (id, version) => authenticatedFetch(`/api/quotes/${id}/accept`, { method: 'POST', body: JSON.stringify({ version, acceptedTerms: true }) }),
  createBalanceInvoice: (id) => authenticatedFetch(`/api/quotes/${id}/balance-invoice`, { method: 'POST', body: '{}' }),
  updateDelivery: (id, payload) => authenticatedFetch(`/api/quotes/${id}/delivery`, { method: 'PATCH', body: JSON.stringify(payload) }),
};

// ─── 客服 API ─────────────────────────────────────

export const salesAPI = {
  getInquiries: (conversationId) => authenticatedFetch(`/api/sales/inquiries${conversationId ? `?conversationId=${encodeURIComponent(conversationId)}` : ''}`),
  getProject: (id) => authenticatedFetch(`/api/sales/projects/${encodeURIComponent(id)}`),
  claim: (id, conversationId) => authenticatedFetch(`/api/sales/inquiries/${encodeURIComponent(id)}/claim`, {
    method: 'POST', body: JSON.stringify({ conversationId: conversationId || undefined }),
  }),
  assign: (id, account) => authenticatedFetch(`/api/sales/inquiries/${encodeURIComponent(id)}/assignment`, {
    method: 'PATCH', body: JSON.stringify({ account }),
  }),
  saveFollowUp: (id, data) => authenticatedFetch(`/api/sales/projects/${encodeURIComponent(id)}/follow-up`, {
    method: 'PATCH', body: JSON.stringify(data),
  }),
};

export const supportAPI = {
  chat: (message) =>
    {
          //处理回调函数逻辑
          return wsClient.send('support.chat', { message });
        },

  getFAQ: () =>
    {
            //处理回调函数逻辑
            return wsClient.send('support.faq');
         },

  getConversation: (conversationId) =>
    wsClient.send('support.conversation.get', conversationId ? { conversationId } : {}),

  sendMessage: (content, conversationId) =>
    wsClient.send('support.message.send', { content, conversationId }),

  requestHuman: () =>
    wsClient.send('support.handoff.request'),

  getQueue: () =>
    wsClient.send('support.queue.list'),

  claimConversation: (conversationId) =>
    wsClient.send('support.conversation.claim', { conversationId }),

  transferConversation: (conversationId, toAccount) =>
    wsClient.send('support.conversation.transfer', { conversationId, toAccount }),

  resolveConversation: (conversationId) =>
    wsClient.send('support.conversation.resolve', { conversationId }),

  getStaff: () =>
    wsClient.send('support.staff.list'),
};

// ─── IM API ───────────────────────────────────────

export const imAPI = {
  getSales: () =>
    {
              //处理回调函数逻辑
              return wsClient.send('im.sales');
            },

  getRooms: () =>
    {
              //处理回调函数逻辑
              return wsClient.send('im.rooms');
            },

  getMessages: (roomId) =>
    {
                 //处理回调函数逻辑
                 return wsClient.send('im.messages', { roomId });
               },

  sendMessage: (content, roomId, toAccount) =>
    {
                 //处理回调函数逻辑
                 return wsClient.send('im.send', { roomId, toAccount, content });
               },
};

// ─── 管理员内容与用户 API ─────────────────────────

export const adminAPI = {
  getUsers: () => {
              //处理回调函数逻辑
              return wsClient.send('admin.users');
            },
  updateUserRole: (account, role) => {
                    return wsClient.send('admin.users.update-role', { account, role });
                  },
  getPrivacyRequests: () => wsClient.send('admin.privacy.requests'),
  updatePrivacyRequest: (id, status) => wsClient.send('admin.privacy.requests.update', { id, status }),
  getArticles: () => {
                 //处理回调函数逻辑
                 return wsClient.send('admin.articles.list');
               },
  createArticle: (article) => {
                   //处理回调函数逻辑
                   return wsClient.send('admin.articles.create', article);
                 },
  deleteArticle: (id) => {
                   //处理回调函数逻辑
                   return wsClient.send('admin.articles.delete', { id });
                 },
  getFaqs: () => {
             //处理回调函数逻辑
             return wsClient.send('admin.faqs.list');
           },
  createFaq: (faq) => {
               //处理回调函数逻辑
               return wsClient.send('admin.faqs.create', faq);
             },
  deleteFaq: (id) => {
               //处理回调函数逻辑
               return wsClient.send('admin.faqs.delete', { id });
             },
};

export { wsClient };
export default { authAPI, behaviorAPI, productAPI, rfqAssortmentAPI, quoteAPI, supportAPI, imAPI, adminAPI };
