# Q1 do you understand payhero
Yes, I understand. **PayHero is a payment aggregation and orchestration platform focused on the Kenyan market**, with its core capability being to help businesses integrate M-Pesa, bank accounts, Paybill/Till and other payment channels into a unified interface, enabling automated collection, reconciliation, and payout.

### Core Positioning
PayHero is not a direct replacement for M-Pesa, but rather an "intermediary layer" built on top of existing payment rails. It connects to your existing M-Pesa Paybill, Buy Goods Till, or bank settlement account, wrapping the originally cumbersome direct integration with Safaricom Daraja API into a cleaner, unified interface.

### Main Capabilities

**Payment Collection**
- **STK Push**: Trigger M-Pesa payment prompts via API, with funds directly deposited into your bound bank, Paybill, or Till
- **Lipwa Link**: Generate shareable payment links that can be sent to customers via WhatsApp, SMS, or social media for one-click payment—no website required
- **WooCommerce Plugin**: WordPress e-commerce stores can install the plugin to automatically support M-Pesa checkout
- **Payment Button**: Embed a payment button on websites

**Reconciliation and Notifications**
- Automated reconciliation engine that matches each payment to the correct account
- Real-time WhatsApp/SMS notifications for every transaction
- Unified dashboard that consolidates payments from multiple channels into one real-time view

**Developer Integration**
- RESTful API, using HTTP Basic Auth for authentication (simpler than Daraja's OAuth 2.0)
- Provides SDKs/plugins for Node.js, PHP, Django, and other languages
- Webhook callbacks notify payment results

**Extended Features**
- **PayPal Integration**: Lipwa Link supports receiving USD payments to PayPal Business accounts
- **Multi-channel Aggregation**: In addition to M-Pesa, it also integrates Airtel, SasaPay, Paystack, and other channels

### Pricing Model
PayHero charges platform transaction fees, which require you to top up a "Service Wallet" in your dashboard to cover them. This fee is separate from Safaricom's Paybill/Till standard rates.

### Comparison with Direct Daraja Integration

| Dimension | Safaricom Daraja (Direct) | PayHero |
|---|---|---|
| Launch Time | 24–48+ hours (requires Org Portal approval) | Minutes |
| Authentication | Two-step OAuth 2.0 | Single-step HTTP Basic Auth |
| Payload Complexity | High (timestamps, Base64 passkey) | Low (standard JSON) |
| Cost | Only Safaricom rates | Safaricom rates + PayHero platform fee |
| Suitable For | High-volume enterprises, fintechs | Startups, MVPs, teams prioritizing speed |

### One Thing to Note
There is also a **completely different product** called "PayHero" (a New Zealand payroll/HR software) that appears in the search results, with no relation to Kenya's PayHero payment platform. If you're asking about the payment platform, focus on payhero.co.ke / payherokenya.com.


# Q2 i want you to help me convert this code to use payhero instead while maintaining response to users since i don't want to change anytging in my front-end ...

Conclusion: **The frontend can remain completely unchanged**. You only need to replace the Paystack calls in the backend with PayHero's STK Push API, while maintaining the original response structure (`success`, `reference`, `status`, `message`, `status_icon`, `status_color`, `user_action`, etc.) for `/api/initialize`, `/api/verify/:reference`, and `/api/status/:reference`.

The core differences are: Paystack uses `Bearer` authentication + `email` + `amount` (in cents); PayHero uses **Basic Auth** + `phone_number` + `amount` (in KES, integer) + `channel_id` + `external_reference****. PayHero's STK Push response returns `reference` and `status` (typically `QUEUED`), and the final payment result is notified via **webhook** or requires **active status query**.

---

## Complete Converted Code

```javascript
const express = require("express");
const axios = require("axios");
const dotenv = require("dotenv");
const cors = require("cors");

dotenv.config();

const app = express();

app.use(
  cors({
    origin: "*",
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);

app.use(express.json());

// ============================================================
// PayHero 配置映射（替代原来的 Paystack keyMap）
// 每个 tenant 对应一组 PayHero 凭据
// ============================================================
const payheroConfigMap = {
  tenant_app_kibet: {
    authToken: process.env.PAYHERO_AUTH_KIBET,
    channelId: process.env.PAYHERO_CHANNEL_KIBET,
  },
  tenant_app_kibet2: {
    authToken: process.env.PAYHERO_AUTH_KIBET2,
    channelId: process.env.PAYHERO_CHANNEL_KIBET2,
  },
  tenant_app_festo: {
    authToken: process.env.PAYHERO_AUTH_FESTO,
    channelId: process.env.PAYHERO_CHANNEL_FESTO,
  },
  tenant_app_kevo: {
    authToken: process.env.PAYHERO_AUTH_KEVO,
    channelId: process.env.PAYHERO_CHANNEL_KEVO,
  },
  tenant_app_jafe: {
    authToken: process.env.PAYHERO_AUTH_JAFE,
    channelId: process.env.PAYHERO_CHANNEL_JAFE,
  },
  tenant_app_jafe2: {
    authToken: process.env.PAYHERO_AUTH_JAFE2,
    channelId: process.env.PAYHERO_CHANNEL_JAFE2,
  },
};

// 默认配置（兜底）
const DEFAULT_PAYHERO = {
  authToken: process.env.PAYHERO_AUTH_TOKEN,
  channelId: process.env.PAYHERO_CHANNEL_ID,
};

function getPayheroConfig(appId) {
  return payheroConfigMap[appId] || DEFAULT_PAYHERO;
}

// ============================================================
// 状态映射（保持前端预期不变）
// PayHero 返回的状态与 Paystack 不同，需要映射到前端认识的状态
// ============================================================
const STATUS_MESSAGES = {
  abandoned: {
    message: "Payment was not completed. Please try again.",
    color: "warning",
    icon: "⏹️",
    userAction: "retry",
  },
  failed: {
    message: "Payment failed. Please check your details and try again.",
    color: "error",
    icon: "❌",
    userAction: "retry",
  },
  ongoing: {
    message:
      "Payment in progress. Please complete the authorization on your phone.",
    color: "info",
    icon: "🔄",
    userAction: "wait",
  },
  pending: {
    message: "Payment is being processed. Please wait...",
    color: "info",
    icon: "⏳",
    userAction: "wait",
  },
  processing: {
    message: "Payment is being processed. This may take a few moments.",
    color: "info",
    icon: "⚙️",
    userAction: "wait",
  },
  queued: {
    message: "Payment has been queued and will be processed shortly.",
    color: "info",
    icon: "📋",
    userAction: "wait",
  },
  reversed: {
    message:
      "Payment was reversed. Please contact support if this was unexpected.",
    color: "warning",
    icon: "↩️",
    userAction: "contact_support",
  },
  success: {
    message: "Payment successful!",
    color: "success",
    icon: "✅",
    userAction: "complete",
  },
  pay_offline: {
    message: "Please complete authorization on your mobile phone.",
    color: "info",
    icon: "📱",
    userAction: "authorize",
  },
  send_otp: {
    message: "OTP sent to your phone. Please enter it to continue.",
    color: "info",
    icon: "🔐",
    userAction: "enter_otp",
  },
};

// PayHero 状态 → 前端兼容状态
function mapPayheroStatus(payheroStatus) {
  if (!payheroStatus) return "pending";
  const s = String(payheroStatus).toUpperCase();
  if (s === "SUCCESS" || s === "COMPLETED" || s === "PAID") return "success";
  if (s === "FAILED" || s === "CANCELLED" || s === "REVERSED") return "failed";
  if (s === "QUEUED" || s === "PENDING" || s === "PROCESSING") return "queued";
  return "pending";
}

// ============================================================
// 初始化支付（原 /api/initialize）
// Paystack: POST https://api.paystack.co/charge
// PayHero:  POST https://backend.payhero.co.ke/api/v2/payments
// ============================================================
app.post("/api/initialize", async (req, res) => {
  const {
    appId,
    email,
    amount,
    phone,
    userId,
    activation_type = "account_activation",
  } = req.body;

  console.log("=== PAYMENT INITIALIZATION REQUEST ===");
  console.log("Request body:", { email, amount, phone, userId, activation_type });

  if (!email || !amount || !phone) {
    return res.status(400).json({
      success: false,
      message: "Email, amount, and phone are required",
    });
  }

  const amountNum = parseFloat(amount);
  if (isNaN(amountNum) || amountNum <= 0) {
    return res.status(400).json({
      success: false,
      message: "Amount must be a positive number",
    });
  }

  try {
    // 格式化手机号：PayHero 接受 2547XXXXXXXX 或 07XXXXXXXX
    let formattedPhone = phone
      .toString()
      .replace(/\s+/g, "")
      .replace(/[-()]/g, "");

    if (formattedPhone.startsWith("+254")) {
      formattedPhone = formattedPhone.slice(1); // +254... → 254...
    } else if (formattedPhone.startsWith("0")) {
      formattedPhone = "254" + formattedPhone.slice(1);
    } else if (!formattedPhone.startsWith("254")) {
      formattedPhone = "254" + formattedPhone;
    }

    const mpesaPhoneRegex = /^254[17]\d{8}$/;
    if (!mpesaPhoneRegex.test(formattedPhone)) {
      return res.status(400).json({
        success: false,
        message:
          "Invalid Kenyan M-Pesa number. Use +2547XXXXXXXX or +2541XXXXXXXX",
      });
    }

    const config = getPayheroConfig(appId);

    if (!config.authToken || !config.channelId) {
      return res.status(500).json({
        success: false,
        message: "Payment configuration missing for this tenant",
      });
    }

    // PayHero STK Push payload
    const payheroPayload = {
      amount: Math.round(amountNum), // PayHero 使用 KES 整数
      phone_number: formattedPhone,
      channel_id: config.channelId,
      provider: "m-pesa",
      external_reference:
        userId || `INV-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      customer_name: email, // 可选
    };

    console.log("PayHero payload:", JSON.stringify(payheroPayload, null, 2));

    const response = await axios.post(
      "https://backend.payhero.co.ke/api/v2/payments",
      payheroPayload,
      {
        headers: {
          Authorization: config.authToken, // 已经是 "Basic xxxxx" 格式
          "Content-Type": "application/json",
        },
        timeout: 30000,
      }
    );

    console.log("PayHero response:", JSON.stringify(response.data, null, 2));

    const data = response.data;
    const reference = data.reference || data.CheckoutRequestID;
    const mappedStatus = mapPayheroStatus(data.status);
    const statusInfo = STATUS_MESSAGES[mappedStatus] || STATUS_MESSAGES.pending;

    const responseData = {
      success: true,
      message: statusInfo.message,
      reference: reference,
      status: mappedStatus, // 前端看到的是映射后的状态
      display_text: data.message || data.status,
      gateway_response: data.message || "",
      status_icon: statusInfo.icon,
      status_color: statusInfo.color,
      user_action: statusInfo.userAction,
      requires_authorization: false, // PayHero STK Push 直接弹窗，无需额外授权步骤
      requires_otp: false,
      timestamp: new Date().toISOString(),
      data: {
        phone: formattedPhone,
        amount: amountNum,
        currency: "KES",
        provider: "mpesa",
      },
    };

    res.status(200).json(responseData);
  } catch (error) {
    console.error("=== PAYMENT INITIALIZATION ERROR ===");

    if (error.response) {
      console.error("PayHero error:", error.response.data);
      const payheroError = error.response.data;
      let userMessage = "Payment initialization failed. Please try again.";
      let errorType = "payment_error";

      if (payheroError.message) {
        if (
          payheroError.message.toLowerCase().includes("phone") ||
          payheroError.message.toLowerCase().includes("msisdn")
        ) {
          userMessage =
            "Invalid phone number format. Please use +2547XXXXXXXX or 07XXXXXXXX.";
          errorType = "phone_format_error";
        } else if (payheroError.message.toLowerCase().includes("amount")) {
          userMessage = "Invalid amount. Minimum amount is KES 10.";
          errorType = "amount_error";
        } else {
          userMessage = payheroError.message;
        }
      }

      res.status(500).json({
        success: false,
        message: userMessage,
        error_type: errorType,
        payhero_error: payheroError,
        timestamp: new Date().toISOString(),
      });
    } else if (error.request) {
      res.status(500).json({
        success: false,
        message: "No response from payment gateway. Please try again.",
        error_type: "gateway_timeout",
        timestamp: new Date().toISOString(),
      });
    } else {
      res.status(500).json({
        success: false,
        message: "Network error. Please check your connection and try again.",
        error_type: "network_error",
        timestamp: new Date().toISOString(),
      });
    }
  }
});

// ============================================================
// 交易验证（原 /api/verify/:reference）
// PayHero 查询交易状态
// ============================================================
app.get("/api/verify/:reference", async (req, res) => {
  const { reference } = req.params;
  const { appId } = req.query;

  console.log("=== TRANSACTION VERIFICATION ===");
  console.log("Reference:", reference);

  if (!reference) {
    return res.status(400).json({
      success: false,
      message: "Reference is required",
    });
  }

  try {
    const config = getPayheroConfig(appId);

    // PayHero 交易状态查询端点
    const response = await axios.get(
      `https://backend.payhero.co.ke/api/v2/transactions/${reference}`,
      {
        headers: {
          Authorization: config.authToken,
        },
        timeout: 15000,
      }
    );

    console.log("Verification response:", JSON.stringify(response.data, null, 2));

    const data = response.data;
    // PayHero 返回结构可能包含 status / transaction_status
    const rawStatus = data.status || data.transaction_status || "pending";
    const mappedStatus = mapPayheroStatus(rawStatus);
    const statusInfo = STATUS_MESSAGES[mappedStatus] || STATUS_MESSAGES.pending;

    const verificationData = {
      success: true,
      paid: mappedStatus === "success",
      status: mappedStatus,
      message: data.message || statusInfo.message,
      status_icon: statusInfo.icon,
      status_color: statusInfo.color,
      user_action: statusInfo.userAction,
      reference: reference,
      amount: data.amount || data.transaction_amount || 0,
      currency: "KES",
      paid_at: data.paid_at || data.completed_at || null,
      created_at: data.created_at || null,
      gateway_response: data.message || data.gateway_response || "",
      metadata: data.metadata || {},
      timestamp: new Date().toISOString(),
    };

    res.json(verificationData);
  } catch (error) {
    console.error("Verification error:", error);

    if (error.response) {
      if (error.response.status === 404) {
        return res.status(404).json({
          success: false,
          message: "Transaction not found. Invalid reference.",
          error_type: "not_found",
          timestamp: new Date().toISOString(),
        });
      }

      res.status(error.response.status).json({
        success: false,
        message: "Unable to verify transaction",
        error_type: "verification_failed",
        payhero_error: error.response.data,
        timestamp: new Date().toISOString(),
      });
    } else {
      res.status(500).json({
        success: false,
        message: "Unable to verify payment status",
        error_type: "verification_error",
        timestamp: new Date().toISOString(),
      });
    }
  }
});

// ============================================================
// 状态轮询（原 /api/status/:reference）
// 逻辑与 verify 类似，但返回更多轮询标志
// ============================================================
app.get("/api/status/:reference", async (req, res) => {
  const { reference } = req.params;
  const { appId } = req.query;

  if (!reference) {
    return res.status(400).json({
      success: false,
      message: "Reference is required",
    });
  }

  try {
    const config = getPayheroConfig(appId);

    const response = await axios.get(
      `https://backend.payhero.co.ke/api/v2/transactions/${reference}`,
      {
        headers: {
          Authorization: config.authToken,
        },
        timeout: 10000,
      }
    );

    const data = response.data;
    const rawStatus = data.status || data.transaction_status || "pending";
    const mappedStatus = mapPayheroStatus(rawStatus);
    const statusInfo = STATUS_MESSAGES[mappedStatus] || STATUS_MESSAGES.pending;

    const statusData = {
      success: true,
      paid: mappedStatus === "success",
      status: mappedStatus,
      message: data.message || statusInfo.message,
      status_icon: statusInfo.icon,
      status_color: statusInfo.color,
      user_action: statusInfo.userAction,
      can_retry: ["abandoned", "failed", "reversed"].includes(mappedStatus),
      requires_action: ["ongoing", "pay_offline", "send_otp"].includes(
        mappedStatus
      ),
      is_processing: ["pending", "processing", "queued"].includes(mappedStatus),
      reference: reference,
      amount: data.amount || data.transaction_amount || 0,
      currency: "KES",
      timestamp: new Date().toISOString(),
    };

    res.json(statusData);
  } catch (error) {
    console.error("Status check error:", error);
    res.status(500).json({
      success: false,
      message: "Unable to check payment status",
      error_type: "status_check_error",
      timestamp: new Date().toISOString(),
    });
  }
});

// ============================================================
// OTP 提交（原 /api/submit-otp）
// PayHero STK Push 通常不需要 OTP，保留端点以兼容前端
// 返回一个合理的响应，避免前端报错
// ============================================================
app.post("/api/submit-otp", async (req, res) => {
  const { otp, reference } = req.body;
  const { appId } = req.query;

  console.log("=== OTP SUBMISSION (PayHero 兼容端点) ===");
  console.log("OTP for reference:", reference);

  if (!otp || !reference) {
    return res.status(400).json({
      success: false,
      message: "OTP and reference are required",
    });
  }

  // PayHero STK Push 是手机弹窗授权，不走 OTP 流程。
  // 这里返回一个"处理中"的响应，让前端继续轮询状态。
  res.json({
    success: true,
    message: "Authorization is handled on your phone. Please wait...",
    status: "processing",
    status_icon: "⚙️",
    status_color: "info",
    timestamp: new Date().toISOString(),
  });
});

// ============================================================
// Webhook（PayHero 回调）
// PayHero 会在支付完成后 POST 到你的 callback URL
// 注意：需要在 PayHero 后台或发起支付时配置 callback_url
// ============================================================
app.post("/api/webhook/payhero", express.json(), async (req, res) => {
  console.log("=== PAYHERO WEBHOOK ===");
  console.log("Body:", JSON.stringify(req.body, null, 2));

  const body = req.body;

  // PayHero webhook 可能包含 status / reference / external_reference
  const status = body.status || body.transaction_status;
  const reference = body.reference || body.CheckoutRequestID;

  if (status && String(status).toUpperCase() === "SUCCESS") {
    console.log("Payment successful via webhook:", {
      reference: reference,
      amount: body.amount,
      phone: body.phone_number,
      external_reference: body.external_reference,
    });

    // 在这里激活用户 / 更新订单 / 发送通知
    // 例如：await activateUser(body.external_reference)
  } else {
    console.log("Webhook event:", status, "for reference:", reference);
  }

  // 始终返回 200，避免 PayHero 重试
  res.json({ received: true, status: "processed" });
});

// 保留原 Paystack webhook 路径，避免前端/配置引用失效
app.post(
  "/api/webhook/paystack",
  express.raw({ type: "application/json" }),
  async (req, res) => {
    console.log("=== PAYSTACK WEBHOOK (已弃用，请迁移到 /api/webhook/payhero) ===");
    res.json({ received: true, status: "deprecated" });
  }
);

// ============================================================
// 健康检查 & API 文档（保持原样）
// ============================================================
app.get("/api/health", (req, res) => {
  res.json({
    status: "healthy",
    service: "payment-api",
    timestamp: new Date().toISOString(),
    version: "1.0.0",
    environment: process.env.NODE_ENV || "development",
  });
});

app.get("/api", (req, res) => {
  res.json({
    name: "Payment Processing API (PayHero)",
    version: "1.0.0",
    endpoints: [
      {
        method: "POST",
        path: "/api/initialize",
        description: "Initialize M-Pesa payment via PayHero STK Push",
        required_fields: ["email", "amount", "phone"],
        optional_fields: ["userId", "activation_type", "appId"],
      },
      {
        method: "GET",
        path: "/api/verify/:reference",
        description: "Verify payment status via PayHero",
      },
      {
        method: "GET",
        path: "/api/status/:reference",
        description: "Check payment status (for polling)",
      },
      {
        method: "POST",
        path: "/api/submit-otp",
        description: "Compatibility endpoint (PayHero uses phone prompt)",
      },
      {
        method: "POST",
        path: "/api/webhook/payhero",
        description: "PayHero webhook for payment notifications",
      },
    ],
  });
});

app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Endpoint not found",
    path: req.path,
    method: req.method,
  });
});

app.use((err, req, res, next) => {
  console.error("Server error:", err);
  res.status(500).json({
    success: false,
    message: "Internal server error",
    error: process.env.NODE_ENV === "development" ? err.message : undefined,
  });
});

const PORT = process.env.PORT || 3001;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`🚀 Payment API Server running on port ${PORT}`);
  console.log("📚 API Documentation: /api");
  console.log("❤️  Health Check: /api/health");
});
```

---

## Environment Variable Changes

Replace the original `PAYSTACK_SECRET_*` with the following:

```env
# PayHero Basic Auth Token for each tenant (format: Basic xxxxx)
PAYHERO_AUTH_KIBET=Basic xxxxx
PAYHERO_AUTH_KIBET2=Basic xxxxx
PAYHERO_AUTH_FESTO=Basic xxxxx
PAYHERO_AUTH_KEVO=Basic xxxxx
PAYHERO_AUTH_JAFE=Basic xxxxx
PAYHERO_AUTH_JAFE2=Basic xxxxx

# Channel ID for each tenant (payment channel ID registered in the PayHero dashboard)
PAYHERO_CHANNEL_KIBET=1234
PAYHERO_CHANNEL_KIBET2=5678
PAYHERO_CHANNEL_FESTO=9012
PAYHERO_CHANNEL_KEVO=3456
PAYHERO_CHANNEL_JAFE=7890
PAYHERO_CHANNEL_JAFE2=2345

# Default fallback
PAYHERO_AUTH_TOKEN=Basic xxxxx
PAYHERO_CHANNEL_ID=1234
```

**How to obtain**:
1. Log in to the [PayHero Portal](https://app.payhero.co.ke) and go to **API Keys** to create an API Key, then copy the **Basic Authorization token**.
2. Go to **Payment Channels** and register your M-Pesa Paybill/Till/Bank Paybill, then copy the assigned **Channel ID**.
3. Top up your **Service Wallet** (PayHero charges a small float fee).

---

## Key Adaptation Notes

**1. Response structure fully preserved**
The `success`, `reference`, `status`, `message`, `status_icon`, `status_color`, `user_action`, `paid`, `can_retry`, `is_processing`, and other fields returned by all endpoints maintain the original field names and value types. The frontend does not need to change any logic.

**2. Status mapping is the key**
PayHero's native statuses are `QUEUED`, `SUCCESS`, `FAILED`, etc., which differ from Paystack's `success`, `failed`, `ongoing`. `mapPayheroStatus()` converts them to the status names the frontend expects. `QUEUED` maps to `queued` (the frontend shows "processing"), and `SUCCESS` maps to `success`.

**3. OTP endpoint retained but non-functional**
PayHero STK Push is authorized via phone popup and does not go through the OTP process. `/api/submit-otp` returns a "processing" response, preventing frontend errors if it still calls this endpoint.

**4. Webhook path changed**
The new path is `/api/webhook/payhero`. The old `/api/webhook/paystack` is retained but returns a deprecated notice. **You need to configure the callback URL in the PayHero portal** (pointing to your server's `/api/webhook/payhero`), or pass `callback_url` in the STK Push request.

**5. Amount handling**
Paystack uses cents (`amount * 100`), while PayHero uses KES integers (`Math.round(amountNum)`). The code has been adjusted accordingly.

**6. Transaction query endpoint**
PayHero's transaction query path is `/api/v2/transactions/{reference}`. If the actual response structure differs slightly, you may need to fine-tune the `data.status` / `data.transaction_status` field extraction in `/api/verify` and `/api/status` based on the actual response.
