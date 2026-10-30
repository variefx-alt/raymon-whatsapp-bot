const QUESTIONS=[
  {q:'Which planet is known as the Red Planet?',a:'B',choices:['A. Venus','B. Mars','C. Jupiter','D. Mercury']},
  {q:'What is the capital of Japan?',a:'C',choices:['A. Seoul','B. Beijing','C. Tokyo','D. Bangkok']},
  {q:'How many sides does a hexagon have?',a:'A',choices:['A. 6','B. 5','C. 7','D. 8']},
  {q:'Which ocean is the largest?',a:'D',choices:['A. Indian','B. Arctic','C. Atlantic','D. Pacific']},
  {q:'Which gas do plants absorb from the air?',a:'B',choices:['A. Oxygen','B. Carbon dioxide','C. Nitrogen','D. Hydrogen']},
  {q:'Who wrote the play Romeo and Juliet?',a:'C',choices:['A. Charles Dickens','B. Jane Austen','C. William Shakespeare','D. George Orwell']},
  {q:'What is 12 × 8?',a:'A',choices:['A. 96','B. 88','C. 108','D. 86']},
  {q:'Which country won the 2022 FIFA World Cup?',a:'D',choices:['A. France','B. Brazil','C. Portugal','D. Argentina']},
  {q:'What is the chemical symbol for gold?',a:'B',choices:['A. Ag','B. Au','C. Go','D. Gd']},
  {q:'Which is the fastest land animal?',a:'C',choices:['A. Lion','B. Horse','C. Cheetah','D. Ostrich']},
  {q:'How many minutes are in two hours?',a:'A',choices:['A. 120','B. 100','C. 90','D. 180']},
  {q:'Which continent is the Sahara Desert in?',a:'D',choices:['A. Asia','B. South America','C. Australia','D. Africa']},
  {q:'What is the closest star to Earth?',a:'B',choices:['A. Sirius','B. The Sun','C. Polaris','D. Alpha Centauri']},
  {q:'In computing, what does CPU stand for?',a:'C',choices:['A. Computer Power Utility','B. Central Program Unit','C. Central Processing Unit','D. Core Processing User']},
  {q:'Which sport uses a shuttlecock?',a:'A',choices:['A. Badminton','B. Tennis','C. Cricket','D. Volleyball']}
];
const JOKES=['Why did the computer go to the doctor? It had a virus.','Why was the math book sad? It had too many problems.','What do you call a bear with no teeth? A gummy bear.'];
const FACTS=['Octopuses have three hearts.','A day on Venus is longer than its year.','Honey can remain edible for an exceptionally long time when sealed and stored well.'];
const RIDDLES=[{q:'I have keys but no locks, space but no room, and you can enter but not go inside. What am I?',a:'keyboard'},{q:'What has a face and two hands but no arms or legs?',a:'clock'},{q:'What gets wetter the more it dries?',a:'towel'}];
const cmd=(name,description,usage,execute,extra={})=>({name,description,usage,category:'Games & fun',...extra,execute});
const shuffle=a=>[...a].sort(()=>Math.random()-.5);
const timers=new Map();
function save(ctx,quiz){ctx.db.set(`quiz:${ctx.jid}`,quiz)}
function startQuestion(ctx,quiz,duration){quiz.answers={};quiz.endsAt=Date.now()+duration*1000;save(ctx,quiz);ctx.reply(renderQuestion(quiz));const timer=setTimeout(async()=>{const current=ctx.db.get(`quiz:${ctx.jid}`);if(!current)return;const correct=current.questions[current.index].a;await ctx.reply(`⏰ Time! The answer was *${correct}*.`);current.index++;if(current.index>=current.questions.length){ctx.db.set(`quiz:${ctx.jid}`,null);timers.delete(ctx.jid);await ctx.reply(scoreboard(current));}else startQuestion(ctx,current,duration);},duration*1000);timers.set(ctx.jid,timer);}
module.exports=[
  ...require('./hack'),
  cmd('quiz','Start a group quiz with several participants','.quiz [number] [seconds]',async(ctx,args)=>{
    if(ctx.db.get(`quiz:${ctx.jid}`))return {ok:false,message:'A quiz is already running here. Use .quiz stop first.'};
    const count=Math.min(10,Math.max(1,Number(args[0])||5)), duration=Math.min(180,Math.max(20,Number(args[1])||30));
    const questions=shuffle(QUESTIONS).slice(0,count); const quiz={questions,index:0,scores:{},answers:{},duration};
    startQuestion(ctx,quiz,duration);
    return {ok:true,sent:true};
  },{groupOnly:true}),
  cmd('answer','Answer the current quiz question','.answer A|B|C|D',async(ctx,args)=>{
    const quiz=ctx.db.get(`quiz:${ctx.jid}`);if(!quiz)return {ok:false,message:'There is no active quiz in this chat.'};
    const answer=String(args[0]||'').toUpperCase();if(!'ABCD'.includes(answer)||answer.length!==1)return {ok:false,message:'Answer with .answer A, B, C, or D.'};
    const user=ctx.sender;if(quiz.answers?.[user])return {ok:false,message:'You already answered this question. Wait for the next one.'};
    const question=quiz.questions[quiz.index];const correct=answer===question.a;quiz.answers=quiz.answers||{};quiz.answers[user]=answer;if(correct){quiz.scores[user]=(quiz.scores[user]||0)+1;ctx.db.score(user,1);}save(ctx,quiz);
    return {ok:true,message:correct?`✅ Correct, @${user.split('@')[0]}! Your answer is recorded.`:`❌ Answer recorded, @${user.split('@')[0]}. Wait for the result when this question ends.`,mentions:[user]};
  },{groupOnly:true}),
  cmd('quizstop','Stop the current quiz','.quiz stop',async ctx=>{const q=ctx.db.get(`quiz:${ctx.jid}`);if(!q)return {ok:true,message:'There is no active quiz.'};if(timers.has(ctx.jid))clearTimeout(timers.get(ctx.jid));timers.delete(ctx.jid);ctx.db.set(`quiz:${ctx.jid}`,null);return {ok:true,message:`Quiz stopped.\n${scoreboard(q)}`};}),
  cmd('leaderboard','Show the top quiz scores','.leaderboard',async ctx=>{const rows=ctx.db.leaderboard(10);return {ok:true,message:`🏆 *Quiz leaderboard*\n${rows.length?rows.map((r,i)=>`${i+1}. @${r.user.split('@')[0]} — ${r.points} point(s), ${r.wins} win(s)`).join('\n'):'No scores yet. Start with .quiz.'}`,mentions:rows.map(r=>r.user)};}),
  cmd('guess','Start a number guessing game or submit a guess','.guess start | .guess 1–20',async(ctx,args)=>{
    const key=`guess:${ctx.jid}`;let game=ctx.db.get(key);
    if(String(args[0]||'').toLowerCase()==='start'){if(game)return {ok:false,message:'A guessing game is already running. Submit .guess 1–20.'};game={number:1+Math.floor(Math.random()*20),endsAt:Date.now()+120000};ctx.db.set(key,game);return {ok:true,message:'🎲 I picked a number from 1 to 20. You have 2 minutes — send .guess followed by your guess.'};}
    if(!game)return {ok:false,message:'Start a game first with .guess start.'};if(Date.now()>game.endsAt){ctx.db.set(key,null);return {ok:true,message:`⏰ Time ran out. The number was ${game.number}. Start again with .guess start.`};}
    const number=Number(args[0]);if(!Number.isInteger(number)||number<1||number>20)return {ok:false,message:'Guess a whole number from 1 to 20.'};
    if(number===game.number){ctx.db.set(key,null);ctx.db.score(ctx.sender,3,true);return {ok:true,message:`🎉 Correct, @${ctx.sender.split('@')[0]}! You earned 3 points.`,mentions:[ctx.sender]};}
    return {ok:true,message:`${number<game.number?'📈 Too low':'📉 Too high'} — try again.`};
  }),
  cmd('trivia','Get one random trivia question','.trivia',async ctx=>{const q=QUESTIONS[Math.floor(Math.random()*QUESTIONS.length)];ctx.db.set(`trivia:${ctx.jid}`,q);return {ok:true,message:`🧠 ${q.q}\n${q.choices.join('\n')}\nAnswer: reply with .triviaanswer A/B/C/D`};}),
  cmd('triviaanswer','Answer the last trivia question','.triviaanswer A|B|C|D',async(ctx,args)=>{const q=ctx.db.get(`trivia:${ctx.jid}`);if(!q)return {ok:false,message:'Ask .trivia first.'};ctx.db.set(`trivia:${ctx.jid}`,null);return {ok:true,message:String(args[0]||'').toUpperCase()===q.a?'🎉 Correct!':'Not quite. The correct answer was '+q.a+'.'};}),
  cmd('joke','Tell a short joke','.joke',async()=>({ok:true,message:`😄 ${JOKES[Math.floor(Math.random()*JOKES.length)]}`})),
  cmd('fact','Share a random fun fact','.fact',async()=>({ok:true,message:`💡 ${FACTS[Math.floor(Math.random()*FACTS.length)]}`})),
  cmd('riddle','Give a riddle','.riddle',async ctx=>{const r=RIDDLES[Math.floor(Math.random()*RIDDLES.length)];ctx.db.set(`riddle:${ctx.jid}`,r);return {ok:true,message:`🧩 ${r.q}\nReply with .riddleanswer your answer`};}),
  cmd('riddleanswer','Check a riddle answer','.riddleanswer answer',async(ctx,args)=>{const r=ctx.db.get(`riddle:${ctx.jid}`);if(!r)return {ok:false,message:'Ask for a .riddle first.'};ctx.db.set(`riddle:${ctx.jid}`,null);return {ok:true,message:args.join(' ').toLowerCase().includes(r.a)?'🎉 You got it!':`The answer was: ${r.a}.`};}),
  cmd('challenge','Send a light-hearted random challenge','.challenge',async()=>({ok:true,message:`🎯 Challenge: ${['Share one thing you learned today.','Name three countries in 10 seconds.','Send a kind message to someone.','Describe your day using only three emojis.'][Math.floor(Math.random()*4)]}`}))
];
function renderQuestion(q){const x=q.questions[q.index];return `🧠 *Quiz ${q.index+1}/${q.questions.length}* (${q.duration}s)\n${x.q}\n${x.choices.join('\n')}\n\nAnswer: *.answer A/B/C/D*`}
function scoreboard(q){const rows=Object.entries(q.scores||{}).sort((a,b)=>b[1]-a[1]);return `🏁 *Quiz results*\n${rows.length?rows.map(([u,s],i)=>`${i+1}. @${u.split('@')[0]} — ${s}`).join('\n'):'No correct answers this round.'}`}
