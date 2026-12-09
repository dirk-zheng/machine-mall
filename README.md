# 参考产品网址
csmology.com


# Vendora Systems

Vendora 是一个面向品牌方、自动售卖机运营商、办公园区、学校、医院和物业公司的 B2B 自动售卖机定制平台。

## 核心能力

- 零食饮料、鲜食冷藏、冷冻、咖啡、工业 PPE 和专业零售机型
- OEM / ODM 柜体、外观、货道、制冷和出货结构定制
- 银行卡、移动钱包、二维码、现金、会员和员工身份识别
- 远程库存、销售、温度、故障和内容管理
- 公开定制询盘、登录 RFQ、在线客服和后台内容管理

## 本地开发

```bash
npm run install:all
npm run dev
npm run dev:server
```

前端默认地址：`http://localhost:5173/`

后端默认地址：`http://localhost:3001/`

## 生产构建

```bash
npm run build
```

Ubuntu 部署说明见 [DEPLOY-UBUNTU.md](./DEPLOY-UBUNTU.md)。

## 报价与支付

- 管理员工作台：`/admin/quotes`
- 客户报价中心：`/account/quotes`
- Stripe Webhook：`/api/payments/stripe/webhook`

在 `server/.env` 配置 `STRIPE_SECRET_KEY` 和 `STRIPE_WEBHOOK_SECRET` 后，可通过 Stripe 托管发票收取银行卡或美国 ACH 定金与尾款。Webhook 至少订阅 `invoice.paid`、`invoice.payment_succeeded`、`invoice.payment_failed` 和 `invoice.voided`。

定金到账后，管理员可在报价工作台发布生产、验收、待发货、已发货、已送达和售后进度。客户在报价中心查看进度及交付信息，包括预计送达日期、承运商和运单号。

本地回归测试使用模拟 Stripe 响应。沙盒测试需要在运行测试的环境中设置 `STRIPE_SECRET_KEY`（`sk_test_…`）。沙盒脚本会创建测试发票、用 Stripe 测试卡收取定金和尾款，再通过 Events API 读取到账事件，用临时密钥签名后回放至本地 webhook 路由。两个脚本均使用内存数据库。验证 Stripe 主动推送时，可使用 Stripe CLI 转发到本地服务，并将 CLI 提供的签名密钥设置为 `STRIPE_WEBHOOK_SECRET`。

```bash
npm --prefix server run test:quote-commerce
npm --prefix server run test:stripe-sandbox
```
