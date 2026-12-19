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
// PayHero configuration map (replaces Paystack keyMap)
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

const DEFAULT_PAYHERO = {
  authToken: process.env.PAYHERO_AUTH_TOKEN,
  channelId: process.env.PAYHERO_CHANNEL_ID,
};

function getPayheroConfig(appId) {
  return payheroConfigMap[appId] || DEFAULT_PAYHERO;
}

// ============================================================
// Status mapping (keeps frontend contract unchanged)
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

// PayHero status -> frontend-compatible status
function mapPayheroStatus(payheroStatus) {
  if (!payheroStatus) return "pending";
  const s = String(payheroStatus).toUpperCase();
  if (s === "SUCCESS" || s === "COMPLETED" || s === "PAID") return "success";
  if (s === "FAILED" || s === "CANCELLED" || s === "REVERSED") return "failed";
  if (s === "QUEUED" || s === "PENDING" || s === "PROCESSING") return "queued";
  if (s === "ONGOING" || s === "PAY_OFFLINE") return "ongoing";
  return "pending";
}

// ============================================================
// Helper: extract a usable reference from PayHero responses.
// PayHero may nest fields under `data`, or return them at top level.
// ============================================================
function extractReference(body) {
  if (!body || typeof body !== "object") return null;
  const inner = body.data && typeof body.data === "object" ? body.data : {};
  return (
    inner.reference ||
    inner.Reference ||
    inner.CheckoutRequestID ||
    inner.checkout_request_id ||
    inner.transaction_reference ||
    body.reference ||
    body.Reference ||
    body.CheckoutRequestID ||
    body.checkout_request_id ||
    body.transaction_reference ||
    null
  );
}

// Helper: extract status from PayHero responses (top-level or nested)
function extractRawStatus(body) {
  if (!body || typeof body !== "object") return null;
  const inner = body.data && typeof body.data === "object" ? body.data : {};
  return (
    inner.status ||
    inner.transaction_status ||
    inner.Status ||
    body.status ||
    body.transaction_status ||
    body.Status ||
    null
  );
}

// Helper: extract message from PayHero responses
function extractMessage(body) {
  if (!body || typeof body !== "object") return "";
  const inner = body.data && typeof body.data === "object" ? body.data : {};
  return (
    inner.message ||
    inner.gateway_response ||
    body.message ||
    body.gateway_response ||
    ""
  );
}

// ============================================================
// PayHero transaction status query.
// PayHero's status endpoint path varies by account/version.
// We try the documented variants in order until one works.
// ============================================================
async function queryPayheroStatus(reference, config) {
  const headers = {
    Authorization: config.authToken,
    "Content-Type": "application/json",
  };

  const attempts = [
    {
      method: "get",
      url: `https://backend.payhero.co.ke/api/v2/transaction-status?reference=${encodeURIComponent(
        reference
      )}`,
      config: { headers, timeout: 15000 },
    },
    {
      method: "post",
      url: "https://backend.payhero.co.ke/api/v2/transactions/status",
      data: { reference },
      config: { headers, timeout: 15000 },
    },
    {
      method: "get",
      url: `https://backend.payhero.co.ke/api/v2/transactions/${encodeURIComponent(
        reference
      )}`,
      config: { headers, timeout: 15000 },
    },
  ];

  let lastError = null;
  for (const attempt of attempts) {
    try {
      const response =
        attempt.method === "get"
          ? await axios.get(attempt.url, attempt.config)
          : await axios.post(attempt.url, attempt.data, attempt.config);

      // If PayHero returns a body we can interpret, accept it.
      if (response && response.data) {
        return response;
      }
    } catch (err) {
      lastError = err;
      // If the endpoint returned 404/405, try the next variant.
      // For other errors (auth, network), stop and surface the error.
      const status = err.response && err.response.status;
      if (status === 404 || status === 405) {
        continue;
      }
      throw err;
    }
  }

  throw lastError || new Error("Unable to query PayHero transaction status");
}

// ============================================================
// Initialize payment (replaces Paystack /charge)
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

  // Format phone number for PayHero (2547XXXXXXXX)
  let formattedPhone = phone
    .toString()
    .replace(/\s+/g, "")
    .replace(/[-()]/g, "");

  if (formattedPhone.startsWith("+254")) {
    formattedPhone = formattedPhone.slice(1);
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
    amount: Math.round(amountNum),
    phone_number: formattedPhone,
    channel_id: Number(config.channelId),
    provider: "m-pesa",
    external_reference:
      userId || `INV-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    customer_name: "Customer",
  };

  // PayHero requires a callback_url for webhook notifications.
  // Only include it if configured, so we don't break accounts that
  // don't use webhooks.
  if (process.env.PAYHERO_CALLBACK_URL) {
    payheroPayload.callback_url = process.env.PAYHERO_CALLBACK_URL;
  }

  console.log("PayHero payload:", JSON.stringify(payheroPayload, null, 2));

  let response;
  try {
    // IMPORTANT: use validateStatus so PayHero's non-2xx responses do
    // NOT throw. PayHero is known to return 4xx/5xx AFTER dispatching
    // the STK push. If we throw here, the frontend gets a 500 even
    // though the user already received the M-Pesa prompt.
    response = await axios.post(
      "https://backend.payhero.co.ke/api/v2/payments",
      payheroPayload,
      {
        headers: {
          Authorization: config.authToken,
          "Content-Type": "application/json",
        },
        timeout: 60000,
        validateStatus: () => true,
      }
    );
  } catch (err) {
    // Network error / timeout. STK may or may not have been sent.
    console.error("=== PAYHERO NETWORK/TIMEOUT ERROR ===", err.message);
    return res.status(502).json({
      success: false,
      message:
        "Payment gateway did not respond in time. Check your phone for the M-Pesa prompt before retrying.",
      error_type: "gateway_timeout",
      timestamp: new Date().toISOString(),
    });
  }

  const body = response.data || {};
  console.log("PayHero raw response (HTTP " + response.status + "):");
  console.log(JSON.stringify(body, null, 2));

  // Try hard to extract a reference from anywhere in the body.
  const reference = extractReference(body);

  // If we have a reference, the STK push was almost certainly dispatched.
  // Return 200 so the frontend can poll — even if PayHero's HTTP status
  // was non-2xx or the body said success:false.
  if (!reference) {
    // No reference at all. Surface a useful error.
    const httpStatus = response.status >= 400 ? 502 : 500;
    const msg =
      extractMessage(body) ||
      body.error ||
      "Payment gateway did not return a reference";
    console.error("=== PAYHERO INITIALIZATION FAILED (no reference) ===", msg);
    return res.status(httpStatus).json({
      success: false,
      message: msg,
      error_type: "no_reference",
      payhero_response: body,
      timestamp: new Date().toISOString(),
    });
  }

  const rawStatus = extractRawStatus(body);
  const mappedStatus = mapPayheroStatus(rawStatus || "QUEUED");
  const statusInfo = STATUS_MESSAGES[mappedStatus] || STATUS_MESSAGES.pending;
  const message = extractMessage(body) || statusInfo.message;

  const responseData = {
    success: true,
    message,
    reference,
    status: mappedStatus,
    display_text: message,
    gateway_response: message,
    status_icon: statusInfo.icon,
    status_color: statusInfo.color,
    user_action: statusInfo.userAction,
    requires_authorization: false,
    requires_otp: false,
    timestamp: new Date().toISOString(),
    data: {
      phone: formattedPhone,
      amount: amountNum,
      currency: "KES",
      provider: "mpesa",
    },
  };

  console.log("Returning to frontend:", JSON.stringify(responseData, null, 2));
  return res.status(200).json(responseData);
});

// ============================================================
// Transaction verification (replaces Paystack /verify/:reference)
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

  const config = getPayheroConfig(appId);
  if (!config.authToken) {
    return res.status(500).json({
      success: false,
      message: "Payment configuration missing for this tenant",
    });
  }

  try {
    const response = await queryPayheroStatus(reference, config);
    const body = response.data || {};
    console.log("Verification response:", JSON.stringify(body, null, 2));

    const rawStatus = extractRawStatus(body);
    const mappedStatus = mapPayheroStatus(rawStatus || "pending");
    const statusInfo = STATUS_MESSAGES[mappedStatus] || STATUS_MESSAGES.pending;
    const inner = body.data && typeof body.data === "object" ? body.data : {};

    const verificationData = {
      success: true,
      paid: mappedStatus === "success",
      status: mappedStatus,
      message: extractMessage(body) || statusInfo.message,
      status_icon: statusInfo.icon,
      status_color: statusInfo.color,
      user_action: statusInfo.userAction,
      reference: reference,
      amount:
        inner.amount ||
        inner.transaction_amount ||
        body.amount ||
        body.transaction_amount ||
        0,
      currency: "KES",
      paid_at:
        inner.paid_at ||
        inner.completed_at ||
        body.paid_at ||
        body.completed_at ||
        null,
      created_at: inner.created_at || body.created_at || null,
      gateway_response:
        inner.gateway_response || body.gateway_response || extractMessage(body),
      metadata: inner.metadata || body.metadata || {},
      timestamp: new Date().toISOString(),
    };

    res.json(verificationData);
  } catch (error) {
    console.error("Verification error:", error.message);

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
// Status polling (replaces Paystack /status/:reference)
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

  const config = getPayheroConfig(appId);
  if (!config.authToken) {
    return res.status(500).json({
      success: false,
      message: "Payment configuration missing for this tenant",
    });
  }

  try {
    const response = await queryPayheroStatus(reference, config);
    const body = response.data || {};

    const rawStatus = extractRawStatus(body);
    const mappedStatus = mapPayheroStatus(rawStatus || "pending");
    const statusInfo = STATUS_MESSAGES[mappedStatus] || STATUS_MESSAGES.pending;
    const inner = body.data && typeof body.data === "object" ? body.data : {};

    const statusData = {
      success: true,
      paid: mappedStatus === "success",
      status: mappedStatus,
      message: extractMessage(body) || statusInfo.message,
      status_icon: statusInfo.icon,
      status_color: statusInfo.color,
      user_action: statusInfo.userAction,
      can_retry: ["abandoned", "failed", "reversed"].includes(mappedStatus),
      requires_action: ["ongoing", "pay_offline", "send_otp"].includes(
        mappedStatus
      ),
      is_processing: ["pending", "processing", "queued"].includes(mappedStatus),
      reference: reference,
      amount:
        inner.amount ||
        inner.transaction_amount ||
        body.amount ||
        body.transaction_amount ||
        0,
      currency: "KES",
      timestamp: new Date().toISOString(),
    };

    res.json(statusData);
  } catch (error) {
    console.error("Status check error:", error.message);
    res.status(500).json({
      success: false,
      message: "Unable to check payment status",
      error_type: "status_check_error",
      timestamp: new Date().toISOString(),
    });
  }
});

// ============================================================
// OTP submission (compatibility endpoint)
// PayHero STK Push uses phone prompt authorization, not OTP.
// Return a "processing" response so the frontend keeps polling.
// ============================================================
app.post("/api/submit-otp", async (req, res) => {
  const { otp, reference } = req.body;
  const { appId } = req.query;

  console.log("=== OTP SUBMISSION (PayHero compatibility endpoint) ===");
  console.log("OTP for reference:", reference);

  if (!otp || !reference) {
    return res.status(400).json({
      success: false,
      message: "OTP and reference are required",
    });
  }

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
// Webhook (PayHero callback)
// PayHero POSTs here after payment completion.
// Configure PAYHERO_CALLBACK_URL in your environment.
// ============================================================
app.post("/api/webhook/payhero", async (req, res) => {
  console.log("=== PAYHERO WEBHOOK ===");
  console.log("Body:", JSON.stringify(req.body, null, 2));

  const body = req.body || {};
  const inner = body.data && typeof body.data === "object" ? body.data : body;
  const status = inner.status || body.status;
  const reference =
    inner.reference ||
    body.reference ||
    inner.CheckoutRequestID ||
    body.CheckoutRequestID;

  if (status && String(status).toUpperCase() === "SUCCESS") {
    console.log("Payment successful via webhook:", {
      reference,
      amount: inner.amount || body.amount,
      phone: inner.phone_number || body.phone_number,
      external_reference: inner.external_reference || body.external_reference,
    });

    // TODO: activate user / update order / send notification
    // await activateUser(inner.external_reference || body.external_reference);
  } else {
    console.log("Webhook event:", status, "for reference:", reference);
  }

  // Always return 200 so PayHero doesn't retry.
  res.json({ received: true, status: "processed" });
});

// Keep old Paystack webhook path so any existing config doesn't break.
// NOTE: mounted without express.raw because the global express.json()
// already consumed the body. This endpoint is deprecated anyway.
app.post("/api/webhook/paystack", async (req, res) => {
  console.log(
    "=== PAYSTACK WEBHOOK (deprecated — migrate to /api/webhook/payhero) ==="
  );
  res.json({ received: true, status: "deprecated" });
});

// ============================================================
// Health check & API docs
// ============================================================
app.get("/api/health", (req, res) => {
  res.json({
    status: "healthy",
    service: "payment-api",
    gateway: "payhero",
    timestamp: new Date().toISOString(),
    version: "1.0.1",
    environment: process.env.NODE_ENV || "development",
  });
});

app.get("/api", (req, res) => {
  res.json({
    name: "Payment Processing API (PayHero)",
    version: "1.0.1",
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

// 404
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Endpoint not found",
    path: req.path,
    method: req.method,
  });
});

// Error handling middleware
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
