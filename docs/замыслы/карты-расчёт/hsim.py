# «Отдел убытия» — расчёт правил, эталон чисел (docs/Правила.md): карты дел, действия, кубик, события, суд, четыре пути к победе.
#   python3 tools/sim.py            — все таблицы, около минуты
#   python3 tools/sim.py --etalon   — tools/etalon.json, с ним сверяются правила игры (npm run etalon)
#   python3 tools/sim.py --dogovor tables|tactics|hosts|party|hand [партий]  — этап 2: расписки, иск, «Взыскание», карты на руке (docs/замыслы/Договор-и-обман.md); tables — было без расписок и стало с ними
# Правила здесь те же, что в игре. Ключ notes — расписки (У-21): включён, без него — игра этапа 1. Ключ hand — карты на руке, в игре их ещё нет: выключен. Первая версия, по концепту, — в репо Штаба.
import json, multiprocessing, os, random, collections, sys, time
HAB=6
P=dict(bans=2, ap=3, cards=2, zone_share=.45, zone_cap=2, start=2, seal0=1, seal_inc=1, seal_cap=4, seal_end=1, end_seals=3, max_seals=1,
       val={1:2,2:3,3:5}, thick=(1,2,2,3,3), need=5, meet_need=4, raid_need=6, raid_signs=3, raid_fee=3, raid_ap=2, raid_cut=1, raid_val=2, raid_thick=1, plan_need=2, plan_bonus=3, force_plus=3, court_fee=1, veto=1, veto_lost=2, cons_fee=1, cons_fee2=2, cons_ap=1, jub=1, ev_seal=1, ev_cut=1,
       move_val=1, move_cut=2, host_gain=1, host_cap=1, left=1, pen=True, fakes=True, stop=1, meet_max=2, meet_thick=2,
       step=(2,6,13,15,15), pen_step=(0,3,5,7,8), move_step=(1,1,3,3,2), found_fee=1, hunter=2, hunter_fee=1, aud=6, aud_sure=6, safe_cap=3, safe_ap=1, safe_need=5, safe_fee=3, safe_gain=3, sorry=1, k_bluff=.45, k_doubt=.1, k_loss=.3, slack=1,
       special=1, rotate=True, notes=True, deck=True, goal='points', dice=True, events=True, counter=True,
       quarters={2:8,3:7,4:7,5:6,6:6}, zones={2:2,3:3,4:3,5:4,6:5}, auto={2:1},
       iou_cut=0, debt_fee=3, debt_gain=1, debt_last=1, card_fee=1, card_gain=1, card_veto=1, brand=True, hand=0, k_brand=.3, k_price=1, k_give=2, k_sly=.6, cardset=(), give='set', when=(0,), back='second', trip='swap', checkany=True, only=None, k_hold=.35, auto_trip=True, nofakes2=False, swap_con=False, dirty=False, ban2=(), k_hit=.36, checktrip=True,
       draft='', row=3, copies=3, tempo='three', when_draw='turn', fresh2=True, no2=(), limit=2, full='skip', first='pts', row_fee=0, peek=1, last_draw=True, no=(), seize_open=False, candy_cut=1, candy_con=True, sick_end=True, sick_aud='', cash=False, back_fee=2, check_price=False, check_last=False, prot='void', spy='take', guar=False, k_keep=.1, k_back=1, candy_busy=False, k_miss=.25, mask=False, gift=None, only_card=None, fate=None, log=None)
# draft — общая колода («Доска и Канцелярия»): '' — нет, 'blind' — все втёмную, 'row' — открытый ряд, 'both' — ряд или Канцелярия на выбор. tempo — когда берут (TEMPO); row — карт в ряду; copies — штук каждого вида; limit — сколько держат;
# full — на руке полно: 'skip' — не берёт, 'burn' — берёт и сбрасывает худшую; first — кто выбирает первым; row_fee — печатей за карту из ряда; peek — сколько карт Канцелярии смотрят, чтобы оставить одну; no — каких видов нет.
# prot — защитная: 'auto' — «Больничный», срабатывает сам, 'void' — «Утратило силу» из независимого отчёта; sick_aud — от чего: 'all' — и от ревизии, 'kl' — только от кляуз, '' — приписок не касается; spy — «Выемка»: 'take' — забрать, 'query' — «Запрос»: увидеть и сжечь за печать
# cash — ненужную карту сдают за печать вместо розыгрыша; back_fee — баллов за «Задним числом»; check_price — «Справка» на чужом деле поднимает и баллы; guar — вместо «Конфет» «Гарантийное письмо»; when_draw — 'quarter' или 'turn' (в начале своего хода); fresh2 — вдвоём ряд меняют целиком; no2 — чего нет вдвоём
# k_keep — цена «поберечь», k_miss — цена зевка соперника; mask — на чужом ходу закрытая карта заменена знаком «?» (проверка, что боты не подглядывают); gift, only_card, fate — опыты: подарок месту, одна и та же карта, удачный или неудачный расклад
# Последняя строка P — расписки. Переселить под расписку — баллы дела −iou_cut вместо −move_cut и без печати, а за должником подпись на деле хозяина до конца следующего хода. debt_… — иск; card_… — «Взыскание»,
# debt_last — вместо него в последнем квартале; brand — с клеймом расписок не берут, а печать за переселение просят всегда; hand — карт на руку за партию
# k_… — привычки ботов, а не правила: как часто за дверью пусто, как часто пусто за чужой, по их мнению, какая доля расчётной потери от проверок их пугает и во что они ценят расписку и клеймо
# что бот делает сам (хозяином при переселении соглашается быть любой); margin — запас выгоды, без которого не бросает
A=lambda *a,margin=0,**k:dict(does=set(a),margin=margin,love=k)       # love — верность своему пути
BOTS=dict(paper=A('sign','send','audit'), risk=A('sign','force','meet','raid','event','audit',margin=-.3,force=2,meet=1,raid=3), trade=A('sign','move','event','send','audit',margin=.5,move=4), faker=A('sign','fake','event','audit',margin=.5,fake=9),
          careful=A('sign','move','force','event','send','audit',margin=.7), mixed=A('sign','move','force','meet','raid','event','fake','send','audit'))
BOTS['novice']=BOTS['blind']=BOTS['mixed']
# Этап 2: игра та же, а слово — разное. Стиль и нрав должника (HONOR), стиль и нрав хозяина (HOST).
#   honest — ставит обещанную подпись всегда; eager — тоже, но берётся за каждую расписку; choosy — тоже, но должает тому, кто скоро закроет всё сам; gain — не ставит, когда действие дороже иска; never — не ставит никогда; last — не ставит в последнем квартале
#   tariff — просит плату за толстое и с четвёртого договора; shark — всегда; soft — принимает даром; loner — не принимает и сам не просит
HONOR=dict(paper='honest',careful='honest',trade='honest'); HOST={}
for base,tail in (('mixed',''),('trade','_trade')):
    for k,h in (('honest','honest'),('cheat','never'),('late','last'),('sly','gain'),('debtor','eager'),('fox','choosy')): BOTS[k+tail]=BOTS[base]; HONOR[k+tail]=h
for k in ('shark','soft','loner'): BOTS[k]=BOTS['mixed']; HOST[k]=k
BOTS['loner']=dict(BOTS['mixed'],does=BOTS['mixed']['does']-{'move'})
MODE={}
for k in ('now','last','none','bully','greedy'): BOTS['c_'+k]=BOTS['mixed']; MODE['c_'+k]=k
for k in ('paper','risk','trade','faker'): BOTS['p_'+k]=dict(BOTS[k]); HONOR['p_'+k]=HONOR.get(k,'gain'); MODE['p_'+k]='now'
BOTS['x_combo']=dict(BOTS['mixed'],love=dict(raid=3,force=3)); MODE['x_combo']='now'      # самовывоз и выезд в один ход
BOTS['x_loan']=dict(BOTS['paper']); HONOR['x_loan']='never'; MODE['x_loan']='now'         # бумага, занимает подпись и не отдаёт
BOTS['x_paperhit']=dict(BOTS['paper']); HONOR['x_paperhit']='honest'; MODE['x_paperhit']='bully'
BOTS['x_trade2']=dict(BOTS['mixed'],love=dict(move=4)); MODE['x_trade2']='now'            # выезд или сбор и договор в один ход
BOTS['x_lastfolder']=dict(BOTS['faker'],does=BOTS['faker']['does']|{'force','meet','move'}); MODE['x_lastfolder']=''
for k in ('row','dark','back','trip','check','sick','candy','seize'): BOTS['d_'+k]=BOTS['mixed']; MODE['d_'+k]='draw '+k      # что берут: всегда ряд, всегда втёмную, всегда этот вид
BOTS['c_skip']=BOTS['mixed']; MODE['c_skip']='skip'                             # забывает и брать
SLIP=dict(novice=.5,blind=1)                             # доля ходов наугад
RUS=dict(paper='бумажный',risk='рисковый',trade='торговец',faker='приписчик',careful='осторожный',mixed='смешанный',novice='новичок',blind='наугад',
         honest='честный',c_skip='не берёт карт',d_row='только с доски',d_dark='только из Канцелярии',d_back='ловит: Задним числом',d_trip='ловит: Командировка',d_check='ловит: Справка',d_sick='ловит: Больничный',d_candy='ловит: Конфеты',d_seize='ловит: Выемка',c_now='сразу',c_last='под конец',c_none='без карт',c_bully='вредина',c_greedy='меняется с отстающим',p_paper='бумага-сразу',p_risk='риск-сразу',p_trade='торг-сразу',p_faker='приписки-сразу',x_combo='сбор и выезд',x_loan='бумага-должник',x_paperhit='бумага-вредина',x_trade2='договор плюс второе',x_lastfolder='папка каждый ход плюс',cheat='кидала',late='кидала под конец',sly='себе на уме',debtor='вечный должник',fox='хитрый должник',fox_trade='торговец-хитрец',debtor_trade='торговец-должник',honest_trade='честный торговец',cheat_trade='торговец-кидала',late_trade='торговец-кидала под конец',sly_trade='торговец себе на уме',shark='акула',soft='добряк',loner='одиночка')
PENALTY=['seal','force','bonus']                         # «Взыскание»: печать (нет — балл), вето на выезды и сборы, премия обманутому
HAND=['back','trip','check']                             # «Задним числом», «Командировка», «Справка о справке»

CARDS=HAND+['sick','candy','seize']                      # «Больничный», «Коробка конфет», «Выемка»
TEMPO=dict(each=lambda q,Q: q>=1, half=lambda q,Q: q%2==1, three=lambda q,Q: q in (1,3,5), late=lambda q,Q: q>=2, never=lambda q,Q: False)
# во что бот ценит карту, когда выбирает: на сколько баллов лишняя карта поднимает место этого стиля (doska.py styli, never), с поправкой на шум
WORTH=dict(paper=dict(back=.1,trip=.9,check=.6,sick=.5,candy=0,seize=.5), risk=dict(back=.5,trip=.6,check=.5,sick=.9,candy=0,seize=.5), trade=dict(back=.2,trip=.4,check=1.1,sick=.4,candy=1.3,seize=.5),
           faker=dict(back=0,trip=.5,check=.4,sick=.6,candy=0,seize=.6), mixed=dict(back=.7,trip=.9,check=.7,sick=.4,candy=.8,seize=.5))

# 24 события: 14 спокойных и 10 рисковых ('r', награда, потеря)
EVENTS=['redaction']*4+['revision']*3+['plan_up','quiet','blank','blank','short','amnesty','jubilee']+[('r',3,2)]*4+[('r',4,3)]*3+[('r',5,4)]*2+[('r',2,1)]
CONS=['m1','m1','m2','seal','seal','thick','thick','ap','neigh','ok']
COURT=['force','meet','move','sign']

def game(st,rng,P=P):
    n=len(st); na=n+P['auto'].get(n,0); nz=P['zones'][n]; Q=P['quarters'][n]; B=[BOTS[s] for s in st]; V=P['val']; N=range(n)
    bans=[set(rng.sample(range(HAB),P['bans'])) for _ in range(na)]
    case=lambda:[rng.sample(range(HAB),2),rng.choice(P['thick']),0,rng.random()]   # привычки, толщина, подписи, номер дела
    legal=lambda c,j: not (c[0][0] in bans[j] or c[0][1] in bans[j])
    sec=[[] for _ in N]; res=[[] for _ in range(na)]; zone=[[case()] for _ in range(nz)]
    seals=[P['seal0']]*n; pts=[0]*n; cnt=[0]*n; plan=[rng.randrange(HAB) for _ in N]; prog=[0]*n
    pen=[0]*n; con=[0]*n; fake=[0]*n; safe=[0]*n; doors=[0]*n   # чистых кварталов подряд, договоры, папки в отчёте и в сейфе, сколько раз закрывал дверь
    veto=[dict() for _ in N]; ap_cut=[0]*n; S=collections.Counter(); src=collections.Counter(); lead=[]
    mar=lambda t,k: P[t][min(k,len(P[t])-1)]             # сколько даёт следующая ступень лестницы
    tot=lambda t,k: sum(mar(t,x) for x in range(k))
    look=lambda t,k: (mar(t,k)+mar(t,k+1))/2
    seen=lambda me,j: safe[j] if me==j else min(P['safe_cap'],int(doors[j]*(1-P['k_doubt'])+.5))   # чужой сейф: видны только закрытые двери
    shown=lambda me,i: pts[i]+tot('step',fake[i]+seen(me,i))+tot('move_step',con[i])
    def audit_ev(i,j):                                  # что даст кляуза на отчёт и на сейф
        top=max(N,key=lambda x: shown(i,x)); p=min(5,max(1,6+fake[j]-P['aud']))/6; p-= (1/6 if seals[j] else 0)
        k=fake[j]+seen(i,j); share=1 if n==2 else 2 if j==top else n; harm=(tot('step',k)-tot('step',k-fake[j]//2)+P['found_fee'])/share
        return p*(P['hunter']+harm)-(1-p)*1
    def crack_ev(i,j):
        top=max(N,key=lambda x: shown(i,x)); sk=seen(i,j); k=fake[j]+sk; harm=(tot('step',k)-tot('step',fake[j])+P['safe_fee']*sk)/(1 if n==2 else 2 if j==top else n)
        full=1-P['k_doubt']**doors[j]                   # пустой сейф: жалобщик извиняется
        return ev_roll(i,0,full*(P['safe_gain']*max(1,sk)+harm)-(1-full)*(P['hunter_fee']+P['sorry']),P['hunter_fee'],P['safe_need'])
    def put(i,c): (res if legal(c,i) else sec)[i].append(c)
    for i in N:
        while len(sec[i])<P['start']: put(i,case())
        res[i].clear()
    def gain(i,v,k): pts[i]+=v; src[st[i],k]+=v
    def close(i,c,v,k):
        gain(i,v,'дела'); cnt[i]+=1; S[k]+=1
        if plan[i] in c[0]:
            prog[i]+=1
            if prog[i]==P['plan_need']: gain(i,P['plan_bonus'],'план'); prog[i]=0; plan[i]=rng.randrange(HAB)
    def cons(i,c=None):
        k=rng.choice(CONS); S['последствия']+=1
        if k=='m1' or (k=='seal' and not seals[i]) or (k=='thick' and not c): gain(i,-P['cons_fee'],'провалы')
        elif k=='m2': gain(i,-P['cons_fee2'],'провалы')
        elif k=='seal': seals[i]-=1
        elif k=='thick': c[1]=min(max(V),c[1]+1)
        elif k=='ap': ap_cut[i]+=P['cons_ap']
        elif k=='neigh': gain(i,-P['cons_fee'],'провалы'); gain((i+1)%n,P['cons_fee'],'провалы')
    # Этап 2. owe[i] — (кому, квартал): за i одна подпись на деле кредитора
    notes=P['notes']; owe=[None]*n; brand=set(); honor=[HONOR.get(s,'gain') for s in st]; host=[HOST.get(s,'tariff') for s in st]; hand=[[] for _ in N]
    closed=[[] for _ in N]; deck2=[]; row=[]; burnt=[]; secret=[None]*n; got=[[] for _ in N]
    kinds=[k for k in CARDS if k not in P['no'] and (n>2 or k!='trip' and k not in P['no2'])] if P['draft'] else []
    if kinds: deck2=kinds*P['copies']; rng.shuffle(deck2)
    def use(i,k):                                       # карта сыграна: закрытая — раньше открытой
        hand[i].remove(k); S['карта: '+k]+=1
        if k in closed[i]: closed[i].remove(k)
        if P['draft']: burnt.append(k)
    def shield(i,why):                                  # «Больничный» срабатывает сам: первая неудача не считается, карта сгорает
        if P['prot']!='auto': return False
        if P['draft'] and 'sick' in hand[i]: use(i,'sick')
        elif P['mask'] and secret[i] and 'sick' in secret[i]: secret[i].remove('sick'); closed[i].pop(); hand[i].remove('?'); burnt.append('sick'); S['карта: sick']+=1
        else: return False
        S['больничный: '+why]+=1; return True
    lying=lambda j,k: hand[j].count(k)>closed[j].count(k)   # лежит открыто: видят все
    fear=lambda i: .4 if P['draft'] and P['prot']=='auto' and 'sick' in hand[i] else 1   # со своим «Больничным» провал не страшен, но карта одна
    def draw():
        if not deck2 and burnt: deck2.extend(burnt); burnt.clear(); rng.shuffle(deck2); S['перетасовок']+=1
        return deck2.pop() if deck2 else None
    W0=[WORTH.get(s.split()[0],WORTH['mixed']) for s in st]
    def worth(i,k):
        x=W0[i][k]; ends=q>=Q-1
        if k=='trip' and (ends or i in brand) or k=='seize' and ends: return 0
        if k=='sick': x+=.8*any(t>=q and (a in B[i]['does']) for a,t in veto[i].items())+.8*any(c[2]<0 for c in sec[i])
        if k=='seize' and not any(closed[j] for j in N if j!=i) and not P['seize_open']: x*=.6
        if ends and k=='check': x*=.7
        return max(0,x*(.7 if k in hand[i] else 1))
    def unseen(i):                                      # что игрок не видел: вся колода без ряда, сброса, своей руки и чужих открытых карт
        c=collections.Counter({k:P['copies'] for k in kinds}); c.subtract(row); c.subtract(burnt); c.subtract(hand[i])
        for j in N:
            if j!=i: c.subtract(hand[j]); c.update(closed[j])
        c.pop('?',None); return {k:v for k,v in c.items() if v>0}
    def blind(i,m=1):                                   # чего ждать от карты втёмную; m=2 — лучшая из двух
        u=unseen(i); t=sum(u.values())
        if not t: return 0
        if m==1: return sum(v*worth(i,k) for k,v in u.items())/t
        e=0; left=1.
        for k,v in sorted(u.items(),key=lambda x:worth(i,x[0])): lo=1-left; hi=lo+v/t; e+=(hi**m-lo**m)*worth(i,k); left-=v/t
        return e
    refreshed=False
    def deal(i):
        nonlocal refreshed
        mode=MODE.get(st[i],''); want=mode[5:] if mode.startswith('draw ') else ''
        if mode=='skip': return
        if len(hand[i])>=P['limit'] and P['full']=='skip': S['не взял: рука полна']+=1; return
        while len(row)<(P['row'] if P['draft']!='blind' else 0) and not (n==2 and P['fresh2'] and refreshed):
            k=draw()
            if k is None: break
            row.append(k)
        refreshed=True
        if P['fate'] and P['fate'][0]==i:               # опыт: из трёх раскладов — лучший или худший для этого места
            pool=row+deck2; best=None
            for _ in range(3):
                x=rng.sample(pool,len(pool)); v=max([worth(i,k) for k in x[:len(row)]] or [worth(i,x[-1])]) if x else 0
                if best is None or (v-best[0])*P['fate'][1]>0: best=(v,x)
            m=len(row); row[:]=best[1][:m]; deck2[:]=best[1][m:]
        k=None; op=False; r=max(row,key=lambda k:(worth(i,k)+99*(k==want),rng.random())) if row else None
        fee=P['row_fee'] if P['draft']=='both' else 0
        if r and seals[i]>=fee and want!='dark' and (P['draft']=='row' or want=='row' or r==want or worth(i,r)-.9*fee>=blind(i,P['peek'])): k=r; op=True; row.remove(r); seals[i]-=fee
        elif P['draft']!='row':
            two=[x for x in (draw() for _ in range(P['peek'])) if x]
            if two: k=max(two,key=lambda k: worth(i,k)+99*(k==want)); two.remove(k); deck2[:0]=two
        if k is None: S['не взял: нет карт']+=1; return
        if P['only_card'] and P['only_card'][0]==i: k=P['only_card'][1]
        S['взято: '+('открыто' if op else 'втёмную')]+=1; S['взяли '+k]+=1; got[i].append(k); hand[i].append(k)
        if not op: closed[i].append(k)
        if len(hand[i])>P['limit']:
            k=min(hand[i],key=lambda k: worth(i,k)); hand[i].remove(k); burnt.append(k); S['сброшено лишних']+=1
            if k in closed[i]: closed[i].remove(k)
    due=lambda i: owe[i] is not None and owe[i][1]<q     # срок — этот ход
    cheats=lambda i: honor[i]=='never' or honor[i]=='last' and q==Q-1
    def breach(i):                                      # что бот отдаст, лишь бы не нарушить: иск, «Взыскание», клеймо
        if honor[i]!='gain': return 99
        return P['k_sly']*(P['debt_fee']+P['debt_gain']/max(1,n-1)+(1.2+P['k_brand']*(Q-1-q)*(2 if 'move' in B[i]['love'] else 1) if q<Q-1 else P['debt_last']))
    iou_price=lambda i,j: 0 if honor[i] in ('never','eager') or honor[i]=='choosy' and sum(c[1]-c[2] for c in sec[j])<=3 else P['k_price']+P['k_give']/max(1,n-1)   # обещанное действие — и чужая подпись, которую оно подарит сопернику
    def sue(i):
        c,_=owe[i]; owe[i]=None; S['иски']+=1; S['обманут '+st[c]]+=1; gain(i,-P['debt_fee'],'иски'); gain(c,P['debt_gain'],'иски')
        if P['brand']: brand.add(i)
        if q==Q-1: gain(i,-P['debt_last'],'иски'); S['иски в последнем']+=1; return
        k=rng.choice(PENALTY); S['взыскание: '+k]+=1
        if k=='seal':
            if seals[i]: seals[i]-=1
            else: gain(i,-P['card_fee'],'иски')
        elif k=='force': veto[i]['force']=max(q+P['card_veto'],veto[i].get('force',-1)); veto[i]['meet']=max(q+P['card_veto'],veto[i].get('meet',-1))
        else: gain(i,-P['card_fee'],'иски'); gain(c,P['card_gain'],'иски')
    def roll(i,bonus,need=P['need']):               # чистая 1 — всегда провал; недостающее можно докупить печатью
        d=rng.randint(1,6); S['броски']+=1; lack=need-bonus-d
        if d==1 or lack>min(seals[i],P['max_seals']): return 0,d
        S['удач']+=1
        if lack>0: seals[i]-=lack; S['куплено печатью']+=1
        return 1,d
    def ev_roll(i,bonus,win,lose,need=P['need']):
        e=0
        for d in range(1,7):
            lack=max(0,need-bonus-d); e+= -lose if d==1 or lack>min(seals[i],P['max_seals']) else win-lack*.9
        return e/6
    def open_safe(i,k):                                 # вскрыли сейф: пропало всё, и штраф за каждую
        S['вскрыто сейфов']+=1; S['вскрыт: '+k]+=1; gain(i,-P['safe_fee']*safe[i],'провалы'); safe[i]=0; doors[i]=0
    def caught(i,d,by=''):                                    # проверка: бросок + папки отчёта сверх первой >= aud; хозяин может отбиться печатью. Чистая 6 — нашли и сейф
        s=d+fake[i]-1; hit=d>=P['aud_sure'] and safe[i]>0
        bad=d!=1 and s>=P['aud'] and fake[i] and not(s==P['aud'] and d<P['aud_sure'] and seals[i])
        if (bad or hit) and (P['sick_aud']=='all' or P['sick_aud']=='kl' and by) and (q<Q-1 or P['sick_end']) and shield(i,'проверка'): return False
        if d>=P['aud_sure'] and doors[i]: open_safe(i,'проверкой')
        if d==1 or s<P['aud'] or not fake[i]: return hit
        if s==P['aud'] and d<P['aud_sure'] and seals[i]: seals[i]-=1; S['отбились печатью']+=1; return False
        S['поймано приписок']+=1; k=max(1,fake[i]//2); fake[i]-=k; gain(i,-P['found_fee'],'провалы'); return True
    def fake_loss(i,o,s):                               # чего ждать от проверок: хозяин считает по оставшимся кварталам
        t=tot('step',o+s); rest=max(0,Q-1-q)
        return (fear(i) if P['sick_aud']=='all' else 1)*P['k_loss']*(min(5,o)/6*(1+.35*rest)*(t-tot('step',o+s-max(1,o//2))+P['found_fee'] if o else 0)+(1/6+.15*rest if s else 0)*(t-tot('step',o)+P['safe_fee']*s))
    safe_worth=lambda i: tot('step',fake[i]+safe[i])-tot('step',fake[i])+P['safe_fee']*safe[i]
    pb=lambda i,c: P['plan_bonus']/P['plan_need'] if plan[i] in c[0] else 0
    val=lambda c: V[c[1]]
    q=0; deck=rng.sample(EVENTS,Q) if P['deck'] else [rng.choice(EVENTS) for _ in range(Q)]
    for q in range(Q):
        ev=deck[q] if P['events'] else 'none'; ev='revision' if P['stop'] and q==Q-1 else ev; jub=0; quiet=False; cut=0
        for i in N: seals[i]=min(P['seal_cap'],seals[i]+P['seal_inc'])
        if ev=='redaction':
            for j in rng.sample(range(na),max(1,na//2)):
                old=rng.choice(sorted(bans[j])); new=rng.choice([k for k in range(HAB) if k not in bans[j]]); bans[j].discard(old); bans[j].add(new)
                if j<n:
                    al=sec[j]+res[j]; sec[j]=[c for c in al if not legal(c,j)]; res[j]=[c for c in al if legal(c,j)]
        elif ev=='plan_up':
            for i in N: put(i,case())
        elif ev=='revision':
            for i in N:
                if fake[i] or doors[i]: caught(i,rng.randint(1,6))
        elif ev=='quiet': quiet=True
        elif ev=='blank': seals=[min(P['seal_cap'],s+P['ev_seal']) for s in seals]
        elif ev=='short': cut=P['ev_cut']
        elif ev=='amnesty': max(zone,key=len).clear()
        elif ev=='jubilee': jub=P['jub']
        elif ev!='none' and P['dice']:
            for i in N:
                go='event' in B[i]['does'] and ev_roll(i,0,ev[1],ev[2])>=B[i]['margin']*.7
                if rng.random()<SLIP.get(st[i],0): go=rng.random()<.5
                if go: S['ввязались']+=1; ok,_=roll(i,0); gain(i,ev[1] if ok else -ev[2],'события')
        took=[0]*na
        if P.get('hand') and q in [h*Q//P['hand'] for h in range(P['hand'])]:
            for i in N: hand[i].append(rng.choice(HAND))
        if P['cardset'] and q in P['when']:
            for i in N:
                if P['only'] and st[i]!=P['only']: continue
                hand[i]+= list(P['cardset']) if P['give']=='set' else [rng.choice(P['cardset'])]
        if kinds and TEMPO[P['tempo']](q,Q) and (P['last_draw'] or q<Q-1):
            turn=[(q+h)%n for h in N]; score=dict(pts=lambda i: pts[i],shown=lambda i: shown(None,i),leader=lambda i: -pts[i],seat=lambda i: 0)[P['first']]
            if n==2 and P['fresh2']: burnt.extend(row); row.clear(); refreshed=False
            S['первый '+st[min(turn,key=score)]]+=1; ahead=max(N,key=lambda i: shown(None,i)); S['первый — лидер']+=min(turn,key=score)==ahead; S['раздач']+=1
            for i in sorted(turn,key=score) if P['when_draw']=='quarter' else (): deal(i)
        if P['gift'] and q==P['gift'][2]: i=P['gift'][0]; hand[i].append(P['gift'][1]); closed[i].append(P['gift'][1])
        for i in [(q+h)%n if P['rotate'] else h for h in N]:
            if kinds and P['when_draw']=='turn' and TEMPO[P['tempo']](q,Q): deal(i)
            if P['mask']:
                for j in N:
                    if j!=i: secret[j]=closed[j]; hand[j]=list((collections.Counter(hand[j])-collections.Counter(closed[j])).elements())+['?']*len(closed[j]); closed[j]=['?']*len(closed[j])
            S['ходы']+=1
            for _ in range(P['cards']):                 # открываются карты дел: место напечатано
                c=case(); z=rng.randrange(nz)
                if rng.random()<P['zone_share'] and len(zone[z])<P['zone_cap']: zone[z].append(c)
                else: put(i,c)
            v_=lambda k: veto[i].get(k,-1)>=q
            ap=P['ap']-ap_cut[i]-cut; ap_cut[i]=0; signs=0; used=set(); last=q==Q-1; b=B[i]; does=b['does']; clean=P['pen']
            for j in N:
                if j!=i and doors[j]: S['окон']+=1; S['точно']+=safe[j]==min(P['safe_cap'],doors[j]); S['точно умно']+=safe[j]==seen(i,j)
            played=False; ap0=ap; mode=MODE.get(st[i],'')
            if P['back']=='debt' and 'back' in hand[i] and due(i) and not cheats(i) and sec[owe[i][0]]:   # долг подписью даром
                k=owe[i][0]; c=min(sec[k],key=lambda c:(c[1]-c[2]==1)*val(c)); hand[i].remove('back'); played=True; S['карта: back']+=1; S['долг картой']+=1; owe[i]=None; S['расписок исполнено']+=1; c[2]+=1
                if c[2]>=c[1]: sec[k].remove(c); close(k,c,val(c),'бумагой')
            hold=P['k_hold']*max(0,Q-1-q) if mode!='now' else 0                 # карту берегут: чем раньше, тем дороже
            if P['draft']: hold=P['k_keep']*max(0,Q-1-q) if mode!='now' and len(hand[i])<P['limit'] else 0
            if mode=='last' and not last: hold=99
            if mode=='none': hold=999
            cards=not P['hand'] and hand[i]
            def note(k,x): S['выгода '+st[i].split()[0]+' '+k]+=x; S['сыграл '+st[i].split()[0]+' '+k]+=1
            while True:
                if (P['hand'] or P['back'] in('sign','debt')) and not played and not ap and 'back' in hand[i] and not v_('sign'):   # «Задним числом»: одна подпись даром — когда ею дело закроется
                    one=[(val(c)+pb(i,c)+(own and len(sec[i])>P['slack'])*3,pl,c) for pl,own in [(sec[i],1)]+[(z,0) for z in zone] for c in pl if c[1]-c[2]==1]
                    if one:
                        _,pl,c=max(one,key=lambda x:x[0]); hand[i].remove('back'); played=True; S['карта: back']+=1; pl.remove(c); close(i,c,val(c)+(jub if c[1]>=3 else 0),'бумагой')
                if cards and not played and P['trip']=='loan' and 'trip' in hand[i] and not ap and not last and i not in brand and owe[i] is None and (n>2 or honor[i]=='never'):
                    js=[j for j in {(i+1)%n,(i-1)%n}-{i} if sec[j]]
                    one=[]
                    for pl,own in [(sec[i],1)]+[(z,0) for z in zone]:
                        for c in pl:
                            left=c[1]-c[2]; x=(val(c)+pb(i,c)) if left==1 else (val(c)+pb(i,c))/left*.8-.5 if own else 0
                            if own and left==1 and clean and P['pen'] and len(sec[i])==P['slack']+1: x+=mar('pen_step',pen[i])+(0 if last else .7*(mar('pen_step',pen[i]+1)-mar('pen_step',0)))
                            one.append((x,rng.random(),pl,c))
                    if js and one:
                        x,_,pl,c=max(one,key=lambda o:o[:2]); j=min(js,key=lambda j:(iou_price(i,j),j==max(N,key=lambda k: shown(i,k)),rng.random()))
                        if x-iou_price(i,j)-hold>0:
                            use(i,'trip'); note('trip',x-iou_price(i,j)); played=True; S['расписки']+=1; S['дал расписку '+st[i]]+=1; S['взял расписку '+st[j]]+=1; owe[i]=(j,q); c[2]+=1
                            if c[2]>=c[1]: pl.remove(c); close(i,c,val(c)+(jub if c[1]>=3 else 0),'бумагой')
                opts=[]; need=sum(sorted(c[1]-c[2] for c in sec[i])[:max(0,len(sec[i])-P['slack'])])
                pv=mar('pen_step',pen[i]) if clean and need<=ap and not v_('sign') else 0   # вымпел ещё достижим
                if pv and not last: pv+=.7*(mar('pen_step',pen[i]+1)-mar('pen_step',0))   # оборвать серию — потерять и следующие ступени
                top=max(N,key=lambda j: shown(i,j))
                for pl,own in [(sec[i],1)]+[(z,0) for z in zone]:
                    for c in pl:
                        full=val(c)+pb(i,c)+(jub if c[1]>=3 else 0)+(.5 if own else 0); r=c[1]-c[2]
                        if not (v_('sign') and signs>=1):
                            disc=1 if r<=ap or not ap else 0 if last else (.8 if own else .3)
                            opts.append((full/r*disc+(pv/need if own and need else 0)-(pv if not own and need+1>ap else 0),'sign',pl,c))
                        if P['dice'] and not quiet and 'force' in does and 'force' not in used and not v_('force') and r>1:
                            opts.append((ev_roll(i,max(0,c[2]),full+P['force_plus'],(1.2+max(0,c[2])*1.5+P['court_fee'])*fear(i))-b['margin']-pv,'force',pl,c))
                    th=sorted([c for c in pl if c[1]<=P['meet_thick']],key=lambda c:-val(c)-pb(i,c))[:P['meet_max']]
                    if th and P['dice'] and not quiet and 'meet' in does and 'meet' not in used and not v_('meet'):
                        opts.append((ev_roll(i,sum(max(0,c[2]) for c in th),sum(val(c)+pb(i,c) for c in th),1.2*fear(i),P['meet_need'])-b['margin']-pv,'meet',pl,th))
                if P['dice'] and not quiet and 'raid' in does and 'raid' not in used and not v_('meet') and ap>=P['raid_ap']:
                    for z in zone:
                        th=sec[i]+z; sg=sum(max(0,c[2]) for c in th)
                        if th: opts.append((ev_roll(i,min(P['raid_signs'],sg),sum(P['raid_val']+(c[1]>=3)*P['raid_thick']+pb(i,c)+(jub if c[1]>=3 else 0) for c in th)+.5*len(sec[i]),(P['raid_fee']+1.3+.9*seals[i]+1.5*sg+safe_worth(i))*fear(i),P['raid_need'])-b['margin']-pv,'raid',z,th))
                if 'move' in does and not v_('move'):
                    for j in {(i+1)%na,(i-1)%na}-{i}:
                        guar=cards and not played and 'candy' in hand[i] and mode!='none' and P['guar'] and i in brand; candy=cards and not played and 'candy' in hand[i] and mode!='none' and not P['guar']
                        if took[j]>=P['host_cap'] and not(candy and P['candy_busy']) or notes and j<n and host[j]=='loner': continue
                        for pl,c in [(sec[i],c) for c in sec[i]]+[(z,c) for z in zone for c in z]:
                            if not legal(c,j): continue
                            fee=1 if j>=n or c[1]>=3 or con[i]>=3 else 0
                            up=max(1,val(c)-P['move_cut'])+pb(i,c)+(.5 if pl is sec[i] else 0)+(mar if last else look)('move_step',con[i])-pv
                            if candy: opts.append((up+max(1,val(c)-P['candy_cut'])-max(1,val(c)-P['move_cut'])-(0 if P['candy_con'] else (mar if last else look)('move_step',con[i]))-hold-(.9/max(1,n-1) if j<n else 0),'move',j,(pl,c,5)))
                            if took[j]>=P['host_cap']: continue
                            if notes and j<n:           # хозяин решает о плате сам: есть открытые дела — возьмёт подпись, нет — печать; с клеймом — только печать
                                fee=1 if host[j]=='shark' or i in brand and host[j]!='soft' else 0 if host[j]=='soft' else fee
                            if not notes or j>=n:
                                if fee and not seals[i]: continue
                                opts.append((up-fee*.9,'move',j,(pl,c,fee))); continue
                            if not last and (i not in brand or guar) and owe[i] is None and sec[j]: opts.append((up+val(c)-P['iou_cut']-max(1,val(c)-P['move_cut'])-iou_price(i,j),'move',j,(pl,c,2)))
                            if not fee: opts.append((up,'move',j,(pl,c,0))); continue
                            if seals[i]: opts.append((up-.9,'move',j,(pl,c,1)))
                            if P['hand'] and 'trip' in hand[i] and not played: opts.append((up-.6,'move',j,(pl,c,3)))
                if P['fakes'] and 'fake' in does and not (last and P['stop']) and 'fake' not in used:
                    now=fake_loss(i,fake[i],safe[i]); up=(mar if last else look)('step',fake[i]+safe[i])-pv
                    opts.append((up-fake_loss(i,fake[i]+1,safe[i])+now,'fake',None,None))
                    if safe[i]<P['safe_cap'] and ap>=P['safe_ap']: opts.append((up-fake_loss(i,fake[i],safe[i]+1)+now-1.3*P['safe_ap'],'hide',None,None))
                if P['counter'] and 'audit' in does and 'audit' not in used and not (last and P['stop']):
                    for j in N:
                        if j==i or P['sick_aud'] and P['prot']=='auto' and lying(j,'sick'): continue
                        if fake[j]>=2: opts.append((audit_ev(i,j),'audit',j,None))
                        if doors[j]: opts.append((crack_ev(i,j),'crack',j,None))
                if P['counter'] and 'send' in does and 'send' not in used:
                    for j in {(i+1)%n,(i-1)%n}-{i}:
                        if not (P['prot']=='auto' and lying(j,'sick')) and pen[j]>=2 and (j==top or n==2) and len(sec[j])<=P['slack']:
                            for z in zone:
                                for c in z:
                                    if not legal(c,j): opts.append((c[1]*.6/(1 if n==2 else 1.5)-pv,'send',j,(z,c)))
                if P['hand'] and 'check' in hand[i] and not played and not last:   # «Справка о справке»: дело соперника толще на подпись или без подписи
                    for j in N:
                        if j!=i and (j==top or n==2):
                            for c in sec[j]:
                                if pen[j]>=2 and len(sec[j])<=2 or c[2]: opts.append(((1.8 if pen[j]>=2 else 1.2)/(1 if n==2 else 1.5),'check',j,c))
                if cards and not played:
                    if 'check' in hand[i]:
                        for j in N:
                            if last and P['draft'] and not P['check_last']: break
                            if j==i or P['prot']=='auto' and lying(j,'sick') or not(j==top or n==2 or mode=='bully' or n==3 and pen[j]>=2): continue
                            for c in sec[j]:
                                if c[1]<max(V):
                                    near=pen[j]>=1 and len(sec[j])<=2 and not last
                                    x=(P['k_hit']*mar('pen_step',pen[j]) if near else 0)-(.3 if c[1]==1 else 0)
                                    if last and c[1]-c[2]==1: x=1.2
                                    opts.append((x/(1 if n==2 else 1.5)-hold*.5+(.5 if mode=='bully' else 0),'check',j,c))
                    if P['cash'] and mode!='none' and seals[i]<(P['end_seals'] if last else P['seal_cap']):
                        k=min(hand[i],key=lambda k: worth(i,k)); opts.append((.9-(0 if last else worth(i,k)+hold),'cash',None,k))
                    if P['prot']=='void' and 'sick' in hand[i] and mode!='none':
                        bad=[c for c in sec[i] if c[2]<0]; x=max([dict(force=2,meet=2,move=1.5,sign=2)[k] for k in COURT if v_(k) and (k in does)] or [0])
                        opts.append((max(x,1.5*bool(bad)+(.5*mar('pen_step',pen[i]) if bad and clean else 0),.9*(seals[i]<P['seal_cap']))-hold,'void',None,bad if bad and not x else None))
                    if 'seize' in hand[i] and not last and mode!='none':      # «Выемка»: какая карта — узнает потом; ждёт среднюю
                        for j in N:
                            pool=hand[j] if P['seize_open'] else closed[j]
                            if j!=i and pool: opts.append((.7*blind(i)*(P['spy']=='take')+1.2*(1 if n==2 else (2 if j==top else 1)/(n-1))-.9/max(1,n-1)-hold,'seize',j,None))
                    if 'trip' in hand[i] and P['trip']=='swap':
                        for j in {(i+1)%na,(i-1)%na}-{i}:
                            for c in sec[i]:
                                if not legal(c,j): continue
                                mine=val(c)+pb(i,c)+.5+(-pv if P['dirty'] else pv/need if need else 0)
                                if j>=n:
                                    if P['auto_trip']: opts.append((mine-1-hold,'swap',j,(c,None)))
                                    continue
                                give=[x for x in sec[j] if legal(x,i)]
                                if not give: continue
                                x=max(give,key=lambda x:(val(x),x[3])); his=val(x)+.5
                                w=1 if n==2 else (2 if j==top else 1)/(n-1)
                                if his-mine/(n-1)<=0 : continue      # сосед откажет
                                if mode=='greedy' and (j==top or val(c)<val(x)): continue
                                opts.append((mine-his*w-1-hold,'swap',j,(c,x)))
                    if 'trip' in hand[i] and P['trip']=='free' and used and not v_('move') and 'move' in does:
                        pass
                if notes and due(i) and not cheats(i):  # долг: подпись на любом открытом деле кредитора, баллы — ему
                    k=owe[i][0]
                    for c in sec[k]: opts.append((breach(i)-(.5+(c[1]-c[2]==1)*.5*val(c))/max(1,n-1),'pay',sec[k],c))
                if b['love']: opts=[(o[0]+b['love'].get('fake' if o[1]=='hide' else o[1],0),)+o[1:] for o in opts]
                more=cards and not played and P['back']=='second' and 'back' in hand[i] and len(used)==P['special'] and not used&set(P['ban2'])
                tripmove=cards and not played and P['trip']=='free' and 'trip' in hand[i]
                if more or tripmove: opts=[((o[0]-hold-(P['back_fee']+P['k_back'] if P['draft'] else 0)-(b['love'].get(o[1],0) if P['draft'] else 0),)+o[1:] if o[1] not in ('sign','check','pay','swap') and len(used)==P['special'] and (more or o[1]=='move') else o) for o in opts]
                opts=[o for o in opts if not(o[1]=='move' and o[3][2]==5 and len(used)==P['special'])]
                opts=[o for o in opts if o[0]>0 and (ap>0 or o[1] in ('fake','check','swap','seize','void','cash')) and (o[1] in ('sign','check','pay','swap','seize','void','cash') or len(used)<P['special'] or len(used)==P['special'] and (more or tripmove and o[1]=='move') and not (len(used)==P['special'] and o[1] in P['ban2']) and not (o[1] in used or {o[1],*used}=={'fake','hide'} and P['nofakes2']))]
                if not opts: break
                o=rng.choice(opts) if rng.random()<SLIP.get(st[i],0) else max(opts,key=lambda o:(o[0],rng.random()))
                _,a,pl,c=o
                if cards and not played and 'check' in hand[i] and P['checkany'] and mode!='none' and not (mode=='last' and not last):   # себе: дело, которое сейчас закроется не бумагой, — толще
                    x=c if a=='force' else c[1] if a=='move' and c[2] not in (0,5) else None
                    if x and x[1]<max(V) and (x[1]==2 or q>=Q-2 or mode=='now'):
                        use(i,'check'); note('check',1); played=True; S['справка себе']+=1; x[1]+=1; continue
                if a=='swap':
                    hand[i].remove('trip'); played=True; S['карта: trip']+=1; S['ранних']+=q<Q//2; mine,his=c; clean=clean and not P['dirty']; sec[i].remove(mine); close(i,mine,val(mine)+(jub if mine[1]>=3 else 0),'командировкой')
                    if pl<n: mine[2]=0; res[pl].append(mine)
                    if his: sec[pl].remove(his); his[2]=0; res[i].append(his); close(pl,his,val(his)+(jub if his[1]>=3 else 0),'командировкой')
                    if P['swap_con'] : con[i]+=1; con[pl]+= 1
                    continue
                if a=='check' and pl==i: S['справка себе']+=1
                if a=='check':
                    use(i,'check'); note('check',o[0]); played=True; S['справка чужому']+=1
                    if shield(pl,'справка'): continue
                    if P['draft'] and not P['check_price']: c[2]-=1; continue
                    if c[1]<max(V): c[1]+=1
                    else: c[2]=max(0,c[2]-1)
                    continue
                if a=='cash':
                    hand[i].remove(c); burnt.append(c); seals[i]+=1; played=True; S['сдано за печать']+=1
                    if c in closed[i]: closed[i].remove(c)
                    continue
                if a=='void':
                    use(i,'sick'); played=True
                    if c: c[0][2]+=1; S['силу утратила справка']+=1
                    elif any(v_(k) for k in COURT): veto[i].clear(); S['силу утратило вето']+=1
                    else: seals[i]=min(P['seal_cap'],seals[i]+1); S['силу утратило ничего']+=1
                    continue
                if a=='seize' and P['spy']=='query':     # «Запрос с уведомлением»: увидеть и сжечь — печать хозяину
                    use(i,'seize'); note('seize',o[0]); played=True; x=rng.randrange(len(closed[pl])); k=closed[pl].pop(x); hand[pl].remove(k)
                    if P['mask']: k=secret[pl].pop(x)
                    burnt.append(k); seals[pl]=min(P['seal_cap'],seals[pl]+1); continue
                if a=='seize':
                    use(i,'seize'); note('seize',o[0]); played=True
                    if P['seize_open']: k=max(hand[pl],key=lambda k: worth(i,k) if k!='?' else blind(i)); x=rng.randrange(len(closed[pl])) if k in closed[pl] else None
                    else: x=rng.randrange(len(closed[pl])); k=closed[pl][x]
                    if x is not None:
                        k=closed[pl].pop(x); hand[pl].remove(k)
                        if P['mask']: k=secret[pl].pop(x)
                    else: hand[pl].remove(k)
                    hand[i].append(k); seals[pl]=min(P['seal_cap'],seals[pl]+1); cards=True
                    if x is not None: closed[i].append(k)      # взятая открыто лежит открыто
                    continue
                ap-=P['safe_ap'] if a=='hide' else P['raid_ap'] if a=='raid' else a!='fake'; S['действия']+=1
                if a=='pay':
                    k=owe[i][0]; owe[i]=None; S['расписок исполнено']+=1; c[2]+=1
                    if c[2]>=c[1]: pl.remove(c); close(k,c,val(c)+(jub if c[1]>=3 else 0),'бумагой')
                    continue
                if a=='sign':
                    c[2]+=1; signs+=1
                    if c[2]>=c[1]: pl.remove(c); close(i,c,val(c)+(jub if c[1]>=3 else 0),'бумагой')
                    continue
                if len(used)==P['special']:
                    if a=='move' and P['trip']=='free' and 'trip' in hand[i]: hand[i].remove('trip'); played=True; S['карта: trip']+=1
                    else: use(i,'back'); note('back',o[0]+hold); gain(i,-P['back_fee']*bool(P['draft']),'карты'); played=True
                    S['второе: '+a]+=1
                used.add(a)
                if a=='audit':
                    S['кляузы']+=1; ok=caught(pl,rng.randint(1,6),'кляуза'); S['броски']+=1; gain(i,P['hunter'] if ok else -P['hunter_fee'],'кляузы'); continue
                if a=='crack':
                    S['жалобы на сейф']+=1; ok,_=roll(i,0,P['safe_need'])
                    if ok and safe[pl] and P['sick_aud'] and shield(pl,'сейф'): ok=0
                    if ok:
                        found=safe[pl]; open_safe(pl,'кляузой')
                        if found: gain(i,P['safe_gain']*found,'кляузы'); continue
                        gain(pl,P['sorry'],'кляузы'); S['извинения']+=1
                    gain(i,-P['hunter_fee'],'кляузы'); continue
                clean=False                             # вымпел — только за ход на одной бумаге
                if a=='force':
                    S['выезды']+=1; ok,d=roll(i,max(0,c[2]))
                    if ok: pl.remove(c); close(i,c,val(c)+P['force_plus']+(jub if c[1]>=3 else 0),'выездом')
                    elif shield(i,'суд'): pass
                    else:
                        S['суды']+=1; veto[i][rng.choice(COURT)]=q+(P['veto_lost'] if d==1 else P['veto']); c[2]=0; gain(i,-P['court_fee'],'провалы')
                        if d==1: pl.remove(c); S['зверь выиграл дело']+=1
                elif a=='meet':
                    S['собрания']+=1; ok,d=roll(i,sum(max(0,x[2]) for x in c),P['meet_need'])
                    if ok:
                        for x in c: pl.remove(x); close(i,x,val(x),'собранием')
                    elif not shield(i,'собрание'): cons(i,c[0])
                elif a=='raid':
                    S['самовывозы']+=1; ok,d=roll(i,min(P['raid_signs'],sum(max(0,x[2]) for x in c)),P['raid_need'])
                    if ok:
                        S['самовывозы удачные']+=1; sec[i].clear(); pl.clear()
                        for x in c: close(i,x,P['raid_val']+(x[1]>=3)*P['raid_thick']+(jub if x[1]>=3 else 0),'самовывозом')
                    elif not shield(i,'самовывоз'):      # вынесли сам отдел: баллы, все печати, подписи, стул начальника — и сейф
                        gain(i,-P['raid_fee'],'провалы'); seals[i]=0; ap_cut[i]+=P['raid_cut']
                        for x in c: x[2]=0
                        if doors[i]: open_safe(i,'самовывозом')
                elif a=='fake': fake[i]+=1; S['приписки']+=1
                elif a=='hide':
                    doors[i]+=1; S['двери']+=1          # что положил, знает только сам
                    k=int(rng.random()>=P['k_bluff'])
                    safe[i]+=k; S['в сейф']+=k; S['обманов']+=not k
                elif a=='send' and shield(pl,'пересылка'): S['переслано впустую']+=1
                elif a=='send': z,x=c; z.remove(x); sec[pl].append(x); S['переслано соседу']+=1
                else:                                   # переселение
                    z,x,fee=c; z.remove(x); took[pl]+=1; con[i]+=fee!=5 or P['candy_con']; close(i,x,val(x)-P['iou_cut'] if fee==2 else max(1,val(x)-P['candy_cut']) if fee==5 else max(1,val(x)-P['move_cut']),'переселением')
                    if pl<n:
                        x[2]=0; res[pl].append(x); gain(pl,P['host_gain'],'хозяину')
                        if fee==2 and i in brand and P['guar']: use(i,'candy'); played=True; seals[pl]=min(P['seal_cap'],seals[pl]+1)
                        if fee==2: owe[i]=(pl,q); S['расписки']+=1; S['взял расписку '+st[pl]]+=1; S['дал расписку '+st[i]]+=1
                        elif fee==3: hand[i].remove('trip'); played=True; S['карта: trip']+=1
                        elif fee==5: seals[pl]=min(P['seal_cap'],seals[pl]+1)
                        elif fee: seals[i]-=1; seals[pl]=min(P['seal_cap'],seals[pl]+1); S['печать хозяину']+=1
                    elif fee!=5: seals[i]-=1
                    if fee==5: use(i,'candy'); note('candy',o[0]+hold); played=True
            if P['mask']:
                for j in N:
                    if j!=i: hand[j]=[k for k in hand[j] if k!='?']+secret[j]; closed[j]=secret[j]
            if notes and due(i):
                if not sec[owe[i][0]]: owe[i]=None; S['подписывать нечего']+=1
                elif not ap0: owe[i]=(owe[i][0],q)      # без единого действия срок переносится
                else: sue(i)
            if clean and len(sec[i])<=P['slack']: gain(i,mar('pen_step',pen[i]),'вымпелы'); pen[i]+=1; S['вымпелы']+=1
            else: pen[i]=0
            S['карт на руке в конце']+=last*len(hand[i])
            for k in hand[i] if last else (): S['сгорело '+k]+=1
        lead.append(max(N,key=lambda j: shown(j,j)))
    for i in N:
        gain(i,-P['left']*len(sec[i]),'хвосты'); gain(i,P['seal_end']*min(P['end_seals'],seals[i]),'печати')
        gain(i,tot('step',fake[i]+safe[i]),'приписки'); gain(i,tot('move_step',con[i]),'договоры')
    key=[(pts[i] if P['goal']=='points' else 0,cnt[i],seals[i],rng.random()) for i in N]
    w=max(N,key=lambda i:key[i]); r=sorted(pts)
    S['лидер середины выиграл']=int(lead[(Q-1)//2]==w); S['больше всех выслал и выиграл']=int(cnt[w]==max(cnt)); S['отрыв']=r[-1]-r[-2]
    if P['log'] is not None: P['log'].append((w,pts,got))
    S['сумма']=sum(pts); S['выслано']=sum(cnt)
    return w,pts,S,src

def run(st,N=500,P=P,label='',full=False,quiet=False,seed=7):
    rng=random.Random(seed); n=len(st); w=collections.Counter(); seat=[0]*n; S=collections.Counter(); src=collections.Counter(); pt=collections.Counter()
    for _ in range(N):
        s=list(st); rng.shuffle(s); a,pts,x,y=game(s,rng,P); w[s[a]]+=1; seat[a]+=1; S.update(x)
        for k,v in y.items(): src[k]+=v
        for i in range(n): pt[s[i]]+=pts[i]
    c=collections.Counter(st); r={k:w[k]/N/c[k] for k in c}
    if quiet: return r,{k:pt[k]/N/c[k] for k in c},S,{k:{b:round(v/N/c[k],1) for (a,b),v in src.items() if a==k} for k in c}
    print(f"{label or n}: честная доля {1/n:.0%} | "+', '.join(f"{RUS[k]}{'×%d'%c[k] if c[k]>1 else ''} {r[k]:.0%} ({pt[k]/N/c[k]:.0f} б.)" for k in c))
    if full:
        print('   места:',' '.join(f'{x/N:.0%}' for x in seat),'| за партию:',', '.join(f'{k} {v/N:.1f}' for k,v in S.items()))
        print('   откуда баллы:',', '.join(f"{k} {sum(v for (a,b),v in src.items() if b==k)/S['сумма']:.0%}" for k in dict.fromkeys(b for a,b in src)),f'| длина ≈ {minutes(S,n,N):.0f} мин')
    return r,S,seat

def deal_run(st,N,D,seed): return run(st,N=N,P=dict(P,**D),quiet=True,seed=seed)         # отдельной функцией: столы считаются параллельно; D — чем правила отличаются от P
def minutes(S,n,N): return (S['ходы']*15+S['действия']*9+S['броски']*6+S['переселением']*15+S['расписки']*6+S['иски']*10+sum(S['карта: '+k] for k in CARDS)*8+(S['взято: открыто']+S['взято: втёмную'])*5)/N/60+P['quarters'][n]/2+S['сдано за печать']*5/N/60

# Эталон: числа правил, колоды и доли побед — одним файлом. С ним сверяется игра.
def etalon(N=6000):
    F=['paper','risk','trade','faker']; M='mixed'
    tables=[F,F+[M],F+[M,M],F+[M,'careful'],F[:3],['paper','risk','faker'],['paper','trade','faker'],['risk','trade','faker'],['paper','risk'],['paper','trade'],['paper','faker'],['risk','trade'],['risk','faker'],['trade','faker'],
            [M,'novice'],[M,'novice','novice','novice'],['paper',M,M,M],['trade',M,M,M]]+[[M]*n for n in range(2,7)]
    out=[]
    with multiprocessing.Pool() as pool: done=pool.starmap(deal_run,[(st,N,{},7) for st in tables])
    for st,(wins,pts,S,_) in zip(tables,done):
        out.append(dict(bots=st,wins={k:round(v,3) for k,v in wins.items()},points={k:round(v,1) for k,v in pts.items()},
                        perGame={RU:round(S[RU]/N,2) for RU in ('выслано','бумагой','выезды','собранием','переселением','приписки','поймано приписок','собрания','самовывозы','самовывозы удачные','самовывозом','двери','в сейф','вскрыто сейфов','кляузы','жалобы на сейф','вымпелы','суды','переслано соседу','ввязались','расписки','расписок исполнено','подписывать нечего','иски')}))
        print(out[-1]['bots'],out[-1]['wins'],flush=True)
    data=dict(games=N,rules=P,events=dict(collections.Counter(map(str,EVENTS))),consequences=dict(collections.Counter(CONS)),court=COURT,penalty=PENALTY,tables=out)
    path=os.path.join(os.path.dirname(os.path.abspath(__file__)),'etalon.json')
    with open(path,'w',encoding='utf-8',newline='\n') as f: json.dump(data,f,ensure_ascii=False,indent=1); f.write('\n')

# Этап 2: те же столы без расписок и с ними и простые тактики — слово держать или нет — против одних смешанных.
# Стол, как в игре: игрок (смешанный, слово держит) и соседи случайных стилей; нрав соседа — не от стиля, а по жребию: LIARS — доля кидал, остальные платят.
LIARS=.5
def party(n,N,seed,me='honest',liars=LIARS):
    rng=random.Random(seed); S=collections.Counter(); w=0; styles=['paper','risk','trade','faker','careful','mixed']
    for k in styles:
        for h in ('honest','never'): BOTS[k+' '+h]=BOTS[k]; HONOR[k+' '+h]=h
    for _ in range(N):
        st=[me]+[k+(' never' if rng.random()<liars else ' honest') for k in rng.sample(styles,n-1)]; a,_,x,_=game(st,rng); w+=a==0
        for name,k in (('взял',f'взял расписку {me}'),('дал',f'дал расписку {me}'),('обманут',f'обманут {me}'),('исков за столом','иски')): S[name]+=x[k]; S['партий, где '+name]+=x[k]>0
    return f"{n} участников, зерно {seed}, {RUS[me]}: побед {w/N:.0%} | "+', '.join(f'{k} {v/N:.2f}' for k,v in S.items())
def dogovor(N,part):
    F=['paper','risk','trade','faker']; M='mixed'; seeds=(7,11); before=dict(notes=False); now={}; cards=dict(hand=2)
    def table(jobs):                                    # (подпись, стол, чем правила отличаются): доли — по двум зёрнам
        with multiprocessing.Pool(2) as pool: done=pool.starmap(deal_run,[(st,N,D,seed) for _,st,D in jobs for seed in seeds],chunksize=1)
        for (name,st,D),a,b in zip(jobs,done[::2],done[1::2]):
            S=a[2]; print(f"{name}: "+', '.join(f"{RUS[k]} {a[0][k]*100:.0f}/{b[0][k]*100:.0f}" for k in dict.fromkeys(st))+f" | {minutes(S,len(st),N):.1f} мин; "+', '.join(f"{k} {S[k]/N:.2f}" for k in ('переселением','расписки','расписок исполнено','подписывать нечего','иски','карта: back','карта: trip','карта: check') if S[k]),flush=True)
    tables=[F,F+[M],F+[M,M],F[:3],['paper','risk','faker'],['paper','trade','faker'],['risk','trade','faker'],['paper','trade'],['risk','trade'],['trade','faker'],[M,'novice']]+[[M]*n for n in range(2,7)]
    if part=='tables': table([(w,st,D) for st in tables for w,D in (('было ',before),('стало',now))])
    for name,who in (('tactics',('honest','cheat','late','debtor','fox')),('hosts',('shark','soft','loner','cheat_trade'))):
        if part==name: table([(f'{n}, честная {100/n:.0f}',[x]+[M]*(n-1),now) for x in who for n in range(2,7)])
    if part=='party':
        with multiprocessing.Pool(2) as pool:
            for line in pool.starmap(party,[(n,N,seed,me) for me in ('honest','cheat') for n in range(2,7) for seed in seeds],chunksize=1): print(line)
    if part=='hand': table([('карты',st,cards) for st in (F,F+[M,M],F[:3],[M,'novice'],[M]*4)])

if __name__=='__main__' and '--dogovor' in sys.argv:
    part,N,*_=sys.argv[sys.argv.index('--dogovor')+1:]+[None]*2; dogovor(int(N or 3000),part or 'tables')
elif __name__=='__main__' and '--etalon' in sys.argv: etalon()
elif __name__=='__main__':
    t0=time.time(); M='mixed'; F=['paper','risk','trade','faker']; mix=lambda **k:dict(P,**k)
    print('== Четыре пути за одним столом'); run(F,N=2000,full=True)
    x=run(F,quiet=True)[3]; print('   среднее на игрока:')
    for k in F: print('   ',RUS[k],x[k])
    run(F+[M]); run(F+[M,M]); run(F+[M,'careful'])
    print('== Втроём и вдвоём')
    for st in (F[:3],['paper','risk','faker'],['paper','trade','faker'],['risk','trade','faker'],['paper','risk'],['paper','trade'],['paper','faker'],['risk','trade'],['risk','faker'],['trade','faker'],[M,'paper'],[M,'risk'],[M,'trade'],[M,'faker']): run(st,N=500)
    print('== Один против трёх смешанных'); [run([k]+[M]*3) for k in F+['careful']]
    print('== Стол из одних смешанных: места, длина'); [run([M]*n,N=700,full=True,label=f'{n} смешанных') for n in range(2,7)]
    print('== Удача: смешанный против новичков (половина ходов наугад) и «наугад»'); [run([M]+['novice']*k) for k in (1,2,3,5)]; run([M,'blind']); run(['paper','novice']); run([M,'novice'],P=mix(dice=False,events=False),label='без бросков и событий')
    print('== Проверка правил'); run(F,P=mix(goal='count'),label='победа по числу высланных'); run(F,P=mix(counter=False),label='соперники не мешают'); run(F+[M],P=mix(special=9),label='особых действий сколько угодно')
    run([M]*4,P=mix(rotate=False),label='первый игрок не меняется',full=True); run([M]*4,P=mix(stop=0),label='без годовой сверки: приписки и кляузы до конца',full=True); run([M]*2,P=mix(auto={}),label='вдвоём без автомата',full=True)
    print(f'время {time.time()-t0:.0f} с')
