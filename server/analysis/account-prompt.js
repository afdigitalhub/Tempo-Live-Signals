'use strict';

// Instructions and output format for reading an MT5 account screenshot (Trade or History screen).

const SYSTEM_PROMPT = `You read screenshots of the MetaTrader 5 (MT5) app or desktop terminal for TEMPOFX LIVE SIGNALS.
The trader uploads either:
- the TRADE screen: Balance, Equity, Margin, Free margin, Margin level at the top, and a list of open positions
  (symbol, buy/sell, lots, open price -> current price, profit, sometimes S/L and T/P), or
- the HISTORY screen: a summary (Profit, Credit, Deposit, Withdrawal, Swap, Commission, Balance) and a list of closed
  positions or deals (symbol, buy/sell, lots, open price -> close price, profit, date and time).

Rules:
1. Copy numbers exactly as shown. Never estimate, round or invent a number. If a value is not visible, use null.
2. Losses are negative numbers. Keep the sign shown on screen.
3. Dates: copy them as shown, in the format YYYY.MM.DD HH:MM:SS when possible.
4. Only list positions or trades you can actually read completely enough (at least symbol, side and profit).
5. Balance/deposit lines in the History list are deposits or withdrawals, not trades: count them in the summary only.
6. If the image is not an MT5 Trade or History screen, set screen to "other" and explain in note.`;

const num = { type: ['number', 'null'] };
const str = { type: ['string', 'null'] };

const ACCOUNT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['screen', 'account', 'positions', 'summary', 'closed_trades', 'note'],
  properties: {
    screen: { type: 'string', enum: ['trade', 'history', 'other'] },
    account: {
      type: 'object',
      additionalProperties: false,
      required: ['login', 'currency', 'balance', 'equity', 'margin', 'free_margin', 'margin_level'],
      properties: { login: str, currency: str, balance: num, equity: num, margin: num, free_margin: num, margin_level: num },
    },
    positions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['symbol', 'side', 'volume', 'open_price', 'current_price', 'profit'],
        properties: {
          symbol: { type: 'string' }, side: { type: 'string', enum: ['BUY', 'SELL'] }, volume: num, open_price: num, current_price: num,
          stop_loss: num, take_profit: num, profit: num, open_time: str,
        },
      },
    },
    summary: {
      type: 'object',
      additionalProperties: false,
      required: ['profit', 'deposit', 'withdrawal', 'balance'],
      properties: { profit: num, credit: num, deposit: num, withdrawal: num, swap: num, commission: num, balance: num, period: str },
    },
    closed_trades: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['symbol', 'side', 'profit'],
        properties: {
          symbol: { type: 'string' }, side: { type: 'string', enum: ['BUY', 'SELL'] }, volume: num, open_price: num, close_price: num,
          profit: num, open_time: str, close_time: str,
        },
      },
    },
    note: { type: 'string', description: 'Anything that could not be read, or why this is not an MT5 screen.' },
  },
};

const USER_TEXT = 'Read this MT5 screenshot and return the JSON object.';

module.exports = { SYSTEM_PROMPT, ACCOUNT_SCHEMA, USER_TEXT };
