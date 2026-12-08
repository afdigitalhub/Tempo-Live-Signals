// TEMPOFX Academy: original lessons written for TEMPOFX traders.
// Blocks: p, h, list, steps, fig (+ caption), rule, mistake, example, quiz.

export const MODULES = [
  {
    id: 'm1', title: 'Reading candlesticks', summary: 'What every candle is telling you about buyers and sellers.',
    lessons: [
      {
        id: 'what-is-a-candle', title: 'What a candlestick shows you', minutes: 4,
        blocks: [
          { p: 'Every candle on your chart is a short story of one period of time: one minute on M1, five minutes on M5, one day on D1. It shows four prices: where price **opened**, the **highest** it went, the **lowest** it went, and where it **closed**.' },
          { fig: 'anatomy', caption: 'The body runs from open to close. The thin lines above and below are the wicks.' },
          { h: 'The body and the wicks' },
          { list: [
            '**Green (bullish) candle:** price closed higher than it opened. Buyers won that period.',
            '**Red (bearish) candle:** price closed lower than it opened. Sellers won that period.',
            '**Wicks** show prices that were reached but not kept. Someone pushed price there, and the other side pushed it back.',
          ] },
          { p: 'Candlestick charts were first used by rice traders in Japan in the 1700s. A merchant named Munehisa Homma is often credited with studying how fear and greed showed up in price. Three hundred years later, the same idea is used on every trading platform in the world.' },
          { rule: 'A candle is only final when it closes. Until then, its body and wicks can still change.' },
          { quiz: [
            { q: 'A candle opened at 1.0850 and closed at 1.0870. What colour is it on a normal chart?', options: ['Green (bullish)', 'Red (bearish)', 'It depends on the wicks'], answer: 0, why: 'It closed higher than it opened, so buyers won the period.' },
            { q: 'What does a long wick above a candle show?', options: ['Buyers kept those high prices', 'Price went up there but was pushed back down', 'The candle has not closed'], answer: 1, why: 'A wick marks prices that were reached and then rejected.' },
          ] },
        ],
      },
      {
        id: 'candle-psychology', title: 'Body size, wicks and who is in control', minutes: 5,
        blocks: [
          { p: 'The shape of a candle tells you how strong each side was. Learn to read these five shapes and you can read any chart.' },
          { fig: 'bodies', caption: 'Big bodies show control. Small bodies show doubt. Long wicks show rejection.' },
          { list: [
            '**Big body, small wicks:** one side was in full control from open to close.',
            '**Small body:** buyers and sellers were almost equal. The market is unsure.',
            '**Long upper wick:** buyers pushed up, but sellers pushed price back down. Higher prices were rejected.',
            '**Long lower wick:** sellers pushed down, but buyers pushed price back up. Lower prices were rejected.',
          ] },
          { rule: 'Where a candle forms matters more than its shape. A rejection wick at a key level means far more than the same wick in the middle of nowhere.' },
          { mistake: 'Trading every big candle you see. A huge candle after a long move is often the last push before the market rests.' },
          { quiz: [
            { q: 'Price is at a strong resistance and a candle closes with a long upper wick and a small body. What is the market saying?', options: ['Buyers are strong here', 'Sellers rejected the higher prices', 'Nothing useful'], answer: 1, why: 'Buyers tried to break higher, sellers pushed price back. At resistance, that is a warning for buyers.' },
          ] },
        ],
      },
    ],
  },
  {
    id: 'm2', title: 'The key candlestick patterns', summary: 'The ten patterns that matter most, and where they work.',
    lessons: [
      {
        id: 'engulfing', title: 'Engulfing candles', minutes: 5,
        blocks: [
          { p: 'An engulfing pattern is two candles. The second candle\'s body completely covers the first candle\'s body. It shows that one side has taken over from the other in a single period.' },
          { fig: 'engulfing-bear', caption: 'Bearish engulfing after a move up: sellers swallowed the buyers\' last candle.' },
          { fig: 'engulfing-bull', caption: 'Bullish engulfing after a move down: buyers swallowed the sellers\' last candle.' },
          { h: 'How to read it' },
          { list: [
            '**Bearish engulfing:** a red body covers the previous body. Sellers took control.',
            '**Bullish engulfing:** a green body covers the previous body. Buyers took control.',
            'The bigger the engulfing body compared to the candle before, the stronger the message.',
          ] },
          { rule: 'An engulfing candle is strongest after a clear move into support or resistance, not in the middle of a range.' },
          { mistake: 'Entering before the engulfing candle closes. If it closes smaller than expected, the pattern is gone.' },
          { quiz: [
            { q: 'For a bullish engulfing pattern, what must the second candle\'s body do?', options: ['Touch the first body', 'Fully cover the first body', 'Have a long upper wick'], answer: 1, why: 'Engulfing means the whole of the first body sits inside the second.' },
          ] },
        ],
      },
      {
        id: 'doji', title: 'Doji, dragonfly and gravestone', minutes: 5,
        blocks: [
          { p: 'A doji opens and closes at almost the same price, so its body is a thin line. It means neither side won the period. After a strong move, that pause can be the first sign the move is tiring.' },
          { fig: 'dojis', caption: 'Three kinds of doji. Where the wick sits tells you who was rejected.' },
          { list: [
            '**Doji:** wicks on both sides. Pure indecision.',
            '**Dragonfly doji:** long lower wick, no upper wick. Sellers pushed down and failed. Bullish at support.',
            '**Gravestone doji:** long upper wick, no lower wick. Buyers pushed up and failed. Bearish at resistance.',
          ] },
          { fig: 'doji-top', caption: 'A doji after a run up, followed by a strong red candle: the move ran out of buyers.' },
          { rule: 'A doji is a warning, not a signal. Wait for the next candle to close in the new direction before acting.' },
        ],
      },
      {
        id: 'pin-bars', title: 'Hammer, shooting star and pin bars', minutes: 5,
        blocks: [
          { p: 'A pin bar has a small body at one end and one long wick, at least twice the size of the body. The long wick is the story: price went there and was thrown back.' },
          { fig: 'hammer', caption: 'Hammer after a fall: sellers pushed hard, buyers took it all back.' },
          { fig: 'shooting-star', caption: 'Shooting star after a rise: buyers pushed hard, sellers took it all back.' },
          { list: [
            '**Hammer (bullish pin bar):** long lower wick, body near the top. Best after a fall into support.',
            '**Shooting star (bearish pin bar):** long upper wick, body near the bottom. Best after a rise into resistance.',
            'The wick should stick out clearly beyond the candles around it.',
          ] },
          { rule: 'Your stop loss goes beyond the tip of the wick. If price breaks the wick, the rejection has failed.' },
          { quiz: [
            { q: 'Where is the stop loss for a trade on a shooting star?', options: ['Just below the body', 'Above the tip of the upper wick', 'At the previous candle\'s low'], answer: 1, why: 'If price goes beyond the wick, the sellers\' rejection has failed, so the idea is wrong.' },
          ] },
        ],
      },
      {
        id: 'stars', title: 'Morning star and evening star', minutes: 4,
        blocks: [
          { p: 'These are three-candle turning patterns. A strong candle, then a small pause candle, then a strong candle the other way that closes deep into the first one.' },
          { fig: 'morning-star', caption: 'Morning star at the end of a fall: sellers, pause, then buyers take over.' },
          { fig: 'evening-star', caption: 'Evening star at the end of a rise: buyers, pause, then sellers take over.' },
          { list: [
            '**Morning star (bullish):** big red candle, small candle, big green candle closing above the middle of the red one.',
            '**Evening star (bearish):** big green candle, small candle, big red candle closing below the middle of the green one.',
          ] },
          { rule: 'The third candle is the confirmation. Without a strong third candle, it is just a pause.' },
        ],
      },
      {
        id: 'inside-bar', title: 'Harami and the inside bar', minutes: 4,
        blocks: [
          { p: 'An inside bar is a candle whose high and low both sit inside the previous candle, called the mother bar. The market is resting and building energy for its next move. When only the bodies are inside, traders call it a harami.' },
          { fig: 'harami', caption: 'The small candle sits completely inside the big one before it.' },
          { list: [
            'With the trend, an inside bar often leads to a breakout in the trend\'s direction.',
            'The mother bar\'s high and low become your trigger levels.',
            'On lower timeframes inside bars appear all the time. They matter most on H4 and D1.',
          ] },
          { mistake: 'Treating every inside bar as a signal. In a choppy market, breakouts fail again and again.' },
        ],
      },
      {
        id: 'tweezers', title: 'Tweezer tops and bottoms', minutes: 3,
        blocks: [
          { p: 'Tweezers are two candles that reach the same high (a top) or the same low (a bottom). The market tested a price twice and was turned back twice. That level is being defended.' },
          { fig: 'tweezers', caption: 'Tweezer top: two attempts at the same high, both rejected.' },
          { list: [
            '**Tweezer top:** same high twice after a rise, usually green then red. Bearish.',
            '**Tweezer bottom:** same low twice after a fall, usually red then green. Bullish.',
          ] },
          { rule: 'Tweezers are strongest when they form at a level you had already marked on your chart.' },
        ],
      },
      {
        id: 'pattern-check', title: 'Pattern check: name that candle', minutes: 3,
        blocks: [
          { p: 'Test yourself. Pick the answer, then read why.' },
          { quiz: [
            { q: 'Small body at the top, long lower wick, after a fall into support.', options: ['Shooting star', 'Hammer', 'Gravestone doji'], answer: 1, why: 'A long lower wick after a fall is a hammer: lower prices were rejected.' },
            { q: 'A red candle whose body completely covers the green body before it, at resistance.', options: ['Bearish engulfing', 'Evening star', 'Inside bar'], answer: 0, why: 'One red body covering the previous green body is a bearish engulfing.' },
            { q: 'A candle whose high and low are both inside the candle before it.', options: ['Doji', 'Tweezer', 'Inside bar'], answer: 2, why: 'That is the definition of an inside bar.' },
            { q: 'Open and close at the same price, long upper wick, no lower wick, at resistance.', options: ['Dragonfly doji', 'Gravestone doji', 'Morning star'], answer: 1, why: 'A gravestone doji shows buyers failing at the top.' },
          ] },
        ],
      },
    ],
  },
  {
    id: 'm3', title: 'Market structure', summary: 'Trends, ranges, support and resistance: the map every pattern sits on.',
    lessons: [
      {
        id: 'trends', title: 'Reading the trend', minutes: 5,
        blocks: [
          { p: 'Before you look at any pattern, answer one question: which way is the market going? Structure tells you.' },
          { fig: 'trend', caption: 'Uptrend: each high is higher (HH) and each pullback stops higher (HL).' },
          { fig: 'downtrend', caption: 'Downtrend: lower highs (LH) and lower lows (LL).' },
          { list: [
            '**Uptrend:** higher highs and higher lows. Look for buys on pullbacks.',
            '**Downtrend:** lower highs and lower lows. Look for sells on pullbacks.',
            '**Trend change:** an uptrend is in doubt when price makes a lower low. A downtrend is in doubt when price makes a higher high.',
          ] },
          { rule: 'Trade with the trend. A bullish pattern in a downtrend is fighting the market.' },
          { quiz: [
            { q: 'Gold makes a high at 3790, pulls back to 3770, then rises to 3796. What is the trend doing?', options: ['Up: a higher high', 'Down: a lower high', 'Nothing yet'], answer: 0, why: '3796 is above the 3790 high, so it is a higher high.' },
          ] },
        ],
      },
      {
        id: 'support-resistance', title: 'Support and resistance', minutes: 5,
        blocks: [
          { p: 'Support is a price where buyers have stepped in before. Resistance is a price where sellers have stepped in before. These are the places where the best trades happen.' },
          { fig: 'levels', caption: 'Old resistance at 109.8 was broken, and later held as support.' },
          { h: 'How to mark them' },
          { steps: [
            'Open a higher timeframe like H4 or D1.',
            'Find prices where the market turned clearly at least twice.',
            'Draw a zone, not a thin line. Price rarely turns at the exact same tick.',
            'Keep only the clearest three or four levels. Too many lines hide the important ones.',
          ] },
          { rule: 'When a level breaks, it often swaps roles: broken resistance becomes support, broken support becomes resistance.' },
        ],
      },
      {
        id: 'trendlines', title: 'Drawing trendlines', minutes: 4,
        blocks: [
          { p: 'A trendline is a sloped support or resistance. In an uptrend you connect the higher lows. In a downtrend you connect the lower highs.' },
          { steps: [
            'Connect two clear swing lows (uptrend) or two clear swing highs (downtrend).',
            'Extend the line to the right.',
            'A third touch that holds confirms the line. That third touch is often a good entry area.',
            'A strong close through the line warns that the trend may be ending.',
          ] },
          { mistake: 'Forcing a line through candle bodies to make it fit. If you have to force it, the line is not there.' },
        ],
      },
      {
        id: 'ranges', title: 'Ranging and choppy markets', minutes: 4,
        blocks: [
          { p: 'Markets do not trend all the time. Often price moves sideways between a clear top and bottom. This is a range.' },
          { fig: 'range', caption: 'A range: buyers defend the bottom, sellers defend the top.' },
          { list: [
            'In a range, sell near the top and buy near the bottom, with a candle signal at the edge.',
            'Do not trade in the middle of a range. There is no edge there, only noise.',
            'A choppy market has no clear top or bottom and candles overlap everywhere. The professional move is to stay out.',
          ] },
          { rule: 'No clear structure, no trade. Sitting out is a position too.' },
        ],
      },
    ],
  },
  {
    id: 'm4', title: 'Timeframes and top-down analysis', summary: 'Use the big picture for direction and the small picture for timing.',
    lessons: [
      {
        id: 'top-down', title: 'Top-down analysis', minutes: 5,
        blocks: [
          { p: 'Every timeframe tells part of the story. Top-down analysis means starting with the big picture and moving down to the small picture to time your entry.' },
          { steps: [
            '**Higher timeframe (D1 or H4):** decide the trend and mark the key levels.',
            '**Middle timeframe (H1):** wait for price to reach one of those levels.',
            '**Entry timeframe (M15 or M5):** wait for a candle signal at the level, in the direction of the bigger trend.',
          ] },
          { example: 'Gold is in an uptrend on H4 and pulls back to support at 3760. On M15, a bullish engulfing candle closes at 3762. That is a buy that agrees with the big picture, with a stop below 3755.' },
          { rule: 'When the small timeframe disagrees with the big one, the big one usually wins.' },
          { p: 'In TEMPOFX you can analyse any one timeframe. For the strongest trades, check the H4 first, then upload your entry chart.' },
          { quiz: [
            { q: 'D1 is in a clear downtrend. On M5 you see a bullish engulfing candle in the middle of nowhere. What do you do?', options: ['Buy straight away', 'Skip it, or wait for a sell setup', 'Double the lot size'], answer: 1, why: 'The small signal fights the big trend and is not at a level. That is a low-quality trade.' },
          ] },
        ],
      },
    ],
  },
  {
    id: 'm5', title: 'Trading strategies', summary: 'Four complete setups: where to enter, where to place the stop, where to take profit.',
    lessons: [
      {
        id: 'pin-bar-strategy', title: 'The pin bar setup', minutes: 6,
        blocks: [
          { p: 'This setup trades a pin bar that forms at a key level, in the direction of the trend.' },
          { fig: 'pin-strategy', caption: 'Uptrend, pullback to old resistance (now support), hammer, then the move continues.' },
          { steps: [
            '**Trend:** confirm the trend on the higher timeframe.',
            '**Level:** wait for a pullback into support (for buys) or resistance (for sells).',
            '**Signal:** a pin bar closes with its long wick rejecting the level.',
            '**Entry:** at the close of the pin bar, or on a small pullback into its body.',
            '**Stop loss:** just beyond the tip of the wick.',
            '**Take profit:** TP1 at the next level, TP2 at the one after.',
          ] },
          { mistake: 'Taking a pin bar against the trend in the middle of a range. Same shape, much weaker trade.' },
        ],
      },
      {
        id: 'engulfing-strategy', title: 'The engulfing setup', minutes: 6,
        blocks: [
          { p: 'An engulfing candle is powerful when other things on the chart agree with it. Traders call that agreement confluence.' },
          { h: 'Where engulfing candles work best' },
          { list: [
            '**At support or resistance** you marked on a higher timeframe.',
            '**At a moving average** in a trend, such as the 21 or 50 EMA, where pullbacks often end.',
            '**At a Fibonacci pullback** of 50% to 61.8% of the last move.',
            '**At a trendline** on its third touch.',
          ] },
          { steps: [
            'Wait for price to reach one of these areas.',
            'Wait for the engulfing candle to close.',
            'Enter at the close. Stop loss beyond the engulfing candle\'s high (sells) or low (buys).',
            'TP1 at the next level. At TP1, close half and move the stop to entry.',
          ] },
          { rule: 'Two reasons to trade are better than one. Three are better than two.' },
        ],
      },
      {
        id: 'inside-bar-strategy', title: 'Inside bar breakout and false breakout', minutes: 6,
        blocks: [
          { p: 'The inside bar can be traded two ways: the breakout with the trend, or the false breakout when the market tricks traders and snaps back.' },
          { h: 'Breakout with the trend' },
          { list: [
            'In an uptrend, place your buy above the mother bar\'s high. In a downtrend, place your sell below its low.',
            'Stop loss on the other side of the mother bar.',
            'Best on H4 and D1, after a strong trending candle.',
          ] },
          { h: 'False breakout' },
          { fig: 'fakey', caption: 'Price dips below the inside bar, closes back inside, then runs the other way.' },
          { list: [
            'Price breaks out of the inside bar but the candle closes back inside the mother bar.',
            'Traders who chased the break are now trapped. Trade the opposite way.',
            'Stop loss beyond the tip of the false break.',
          ] },
          { mistake: 'Chasing every breakout the moment it happens. Waiting for the close protects you from false breaks.' },
        ],
      },
      {
        id: 'confluence-checklist', title: 'The TEMPOFX trade checklist', minutes: 4,
        blocks: [
          { p: 'Before every trade, run this checklist. It is the same thinking the TEMPOFX signal engine uses when it reads your chart.' },
          { steps: [
            '**Trend:** is the market clearly trending or clearly ranging?',
            '**Level:** is price at support, resistance or a trendline?',
            '**Signal:** has a candle pattern closed at that level?',
            '**Room:** is the next level far enough away for TP1?',
            '**Reward:** does TP1 pay at least as much as the stop loss risks?',
          ] },
          { rule: 'If any answer is no, the trade is a WAIT. Missing a trade costs nothing. A bad trade costs money.' },
        ],
      },
    ],
  },
  {
    id: 'm6', title: 'Money management and mindset', summary: 'How professionals stay in the game long enough to win.',
    lessons: [
      {
        id: 'risk-per-trade', title: 'Risk per trade and lot size', minutes: 5,
        blocks: [
          { p: 'The most important number in trading is not your entry. It is how much you can lose on one trade. Professionals risk a small, fixed part of their balance, usually 1% to 2%.' },
          { example: 'Balance $500. Risk 1% = $5. Gold stop loss is $5 away from entry. At 0.01 lot, a $1 move in gold is $1, so a $5 stop loses $5. Lot size: 0.01.' },
          { list: [
            'With 1% risk, even 10 losses in a row leave you with about 90% of your account.',
            'With 20% risk, 5 losses in a row can wipe out most of your account.',
            'Lot size changes with the stop. A wider stop needs a smaller lot.',
          ] },
          { p: 'TEMPOFX works out the lot size for you under every signal. Enter your balance and choose your risk.' },
          { rule: 'Decide the loss before you enter. Never move your stop loss further away.' },
          { quiz: [
            { q: 'Balance $1,000, risk 2%. What is the most you should lose on one trade?', options: ['$2', '$20', '$200'], answer: 1, why: '2% of $1,000 is $20.' },
          ] },
        ],
      },
      {
        id: 'reward-risk', title: 'Reward to risk: why you can win with fewer wins', minutes: 5,
        blocks: [
          { p: 'Reward to risk compares what a trade can make with what it can lose. A trade that risks $10 to make $20 is 1:2.' },
          { example: '10 trades, each risking $10 to make $20. You win only 4 and lose 6. Wins: 4 × $20 = $80. Losses: 6 × $10 = $60. You are still up $20.' },
          { list: [
            'At 1:1 you must win more than half your trades to make money.',
            'At 1:2 you can be wrong more often than right and still grow.',
            'Closing half at TP1 and moving your stop to entry turns many losing trades into break-even trades.',
          ] },
          { rule: 'Aim for trades where TP1 pays at least the risk, and let part of the trade run to TP2.' },
        ],
      },
      {
        id: 'mindset-journal', title: 'Discipline, emotions and your journal', minutes: 5,
        blocks: [
          { p: 'Most traders do not lose because their strategy is bad. They lose because fear and greed make them break their own rules.' },
          { list: [
            '**Revenge trading:** jumping back in after a loss to win it back. Take a break instead.',
            '**Overtrading:** taking trades because you are bored, not because the checklist says yes.',
            '**Moving the stop:** hoping a losing trade will come back. It turns small losses into big ones.',
            '**Doubling the lot after a loss:** the fastest way to empty an account.',
          ] },
          { h: 'Keep a journal' },
          { p: 'Write down every trade: why you took it, how you felt, and what happened. After 20 trades you will see your own patterns, good and bad. The TEMPOFX Journal does this for you, and your MT5 screenshots fill it in.' },
          { rule: 'One good trade at a time. Protect your account first, and profits follow.' },
          { quiz: [
            { q: 'You just lost two trades in a row. What is the professional move?', options: ['Double the lot to win it back', 'Step away, review the trades in your journal', 'Trade a different pair at random'], answer: 1, why: 'Stepping back and reviewing stops one bad day from becoming a disaster.' },
          ] },
        ],
      },
    ],
  },
];

export const LESSONS = MODULES.flatMap((m) => m.lessons.map((l) => ({ ...l, module: m })));
export const lessonById = (id) => LESSONS.find((l) => l.id === id) || null;
