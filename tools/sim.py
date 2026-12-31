# «Отдел убытия» — расчёт правил, эталон чисел (docs/Правила.md): карты дел, действия, кубик, события, суд, четыре пути к победе.
#   python3 tools/sim.py            — все таблицы, около минуты
#   python3 tools/sim.py --etalon   — tools/etalon.json и tools/etalon-karty.json, с ними сверяется игра без приказов и с приказами (npm run etalon). Число следом — проба: столько партий на стол, файлы не пишутся
#   python3 tools/sim.py --dogovor tables|tactics|hosts|party [партий]  — этап 2: расписки, иск, «Взыскание» (docs/замыслы/Договор-и-обман.md); tables — было без расписок и стало с ними
# Правила здесь те же, что в игре. Ключ notes — расписки (У-21): включён, без него — игра этапа 1. Ключ orders — приказы (У-27…У-30): выключен, со включённым считается второй эталон. Первая версия, по концепту, — в репо Штаба.
import json, multiprocessing, os, random, collections, sys, time
HAB=6
P=dict(bans=2, ap=3, cards=2, zone_share=.45, zone_cap=2, start=2, seal0=1, seal_inc=1, seal_cap=4, seal_end=1, end_seals=3, max_seals=1,
       val={1:2,2:3,3:5}, thick=(1,2,2,3,3), need=5, meet_need=4, raid_need=6, raid_signs=3, raid_fee=3, raid_ap=2, raid_cut=1, raid_val=2, raid_thick=1, plan_need=2, plan_bonus=3, force_plus=3, court_fee=1, veto=1, veto_lost=2, cons_fee=1, cons_fee2=2, cons_ap=1, jub=1, ev_seal=1, ev_cut=1,
       move_val=1, move_cut=2, host_gain=1, host_cap=1, left=1, pen=True, fakes=True, stop=1, meet_max=2, meet_thick=2,
       step=(2,6,13,15,15), pen_step=(0,3,5,7,8), move_step=(1,1,3,3,2), found_fee=1, hunter=2, hunter_fee=1, aud=6, aud_sure=6, safe_cap=3, safe_ap=1, safe_need=5, safe_fee=3, safe_gain=3, sorry=1, k_bluff=.45, k_doubt=.1, k_loss=.3, slack=1,
       special=1, rotate=True, notes=True, deck=True, goal='points', dice=True, events=True, counter=True,
       quarters={2:8,3:7,4:7,5:6,6:6}, zones={2:2,3:3,4:3,5:4,6:5}, auto={2:1},
       iou_cut=0, debt_fee=3, debt_gain=1, debt_last=1, card_fee=1, card_gain=1, card_veto=1, brand=True, k_brand=.3, k_price=1, k_give=2, k_sly=.6,
       orders=False, order_copies=3, order_row=3, order_hand=2, order_quarters=(2,4,6), back_fee=2, trip_signs=1, check_signs=1, void_seals=1, candy_cut=2, candy_seals=1, seize_seals=1, k_keep=.1, k_back=1, k_hit=.36)
# Последняя строка P — приказы: штук каждого вида, открыто на Доске, предел руки, когда берут; дальше — числа шести карт. k_keep — во что бот ценит «придержать» приказ за каждый оставшийся квартал, k_back — запас, с которым он платит за «Задним числом»,
# k_hit — какой долей вымпела соперника он ценит «Справку» на его деле.
# Строка перед ней — расписки. Переселить под расписку — баллы дела −iou_cut вместо −move_cut и без печати, а за должником подпись на деле хозяина до конца следующего хода. debt_… — иск; card_… — «Взыскание»,
# debt_last — вместо него в последнем квартале; brand — с клеймом расписок не берут, а печать за переселение просят всегда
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
SLIP=dict(novice=.5,blind=1)                             # доля ходов наугад
RUS=dict(paper='бумажный',risk='рисковый',trade='торговец',faker='приписчик',careful='осторожный',mixed='смешанный',novice='новичок',blind='наугад',
         honest='честный',cheat='кидала',late='кидала под конец',sly='себе на уме',debtor='вечный должник',fox='хитрый должник',fox_trade='торговец-хитрец',debtor_trade='торговец-должник',honest_trade='честный торговец',cheat_trade='торговец-кидала',late_trade='торговец-кидала под конец',sly_trade='торговец себе на уме',shark='акула',soft='добряк',loner='одиночка')
PENALTY=['seal','force','bonus']                         # «Взыскание»: печать (нет — балл), вето на выезды и сборы, премия обманутому
ORDERS=['back','trip','check','void','candy','seize']    # «Задним числом», «Командировка» (вдвоём её нет), «Справка о справке», «Утратило силу», «Коробка конфет», «Выемка»
# Во что бот ценит приказ, когда берёт: на сколько баллов лишняя карта поднимает место этого стиля, с поправкой на шум. «Конфеты» — при цене −2 (У-30)
ORDER_WORTH=dict(paper=dict(back=.1,trip=.9,check=.6,void=.5,candy=0,seize=.5), risk=dict(back=.5,trip=.6,check=.5,void=.9,candy=0,seize=.5), trade=dict(back=.2,trip=.4,check=1.1,void=.4,candy=.7,seize=.5),
                 faker=dict(back=0,trip=.5,check=.4,void=.6,candy=0,seize=.6), mixed=dict(back=.7,trip=.9,check=.7,void=.4,candy=.4,seize=.5))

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
    notes=P['notes']; owe=[None]*n; brand=set(); honor=[HONOR.get(s,'gain') for s in st]; host=[HOST.get(s,'tariff') for s in st]
    # Приказы. hand — что на руке, shut — какие из них взяты вслепую; row — Доска, inbox — «Входящие», burnt — сброс. Чужая «Справка» на деле — подпись в минус: c[2] меньше нуля
    hand=[[] for _ in N]; shut=[[] for _ in N]; row=[]; burnt=[]; inbox=[]; kinds=[k for k in ORDERS if n>2 or k!='trip'] if P['orders'] else []
    if kinds: inbox=kinds*P['order_copies']; rng.shuffle(inbox)
    def draw():                                         # кончились «Входящие» — замешан сброс
        if not inbox and burnt: inbox.extend(burnt); burnt.clear(); rng.shuffle(inbox)
        return inbox.pop() if inbox else None
    def refill():
        while len(row)<P['order_row']:
            k=draw()
            if k is None: return
            row.append(k)
    def use(i,k):                                       # приказ сыгран; из двух одинаковых уходит закрытый
        hand[i].remove(k); burnt.append(k); S['сыграно '+k]+=1
        if k in shut[i]: shut[i].remove(k)
    def order_worth(i,k):
        x=ORDER_WORTH.get(st[i].split()[0],ORDER_WORTH['mixed'])[k]; ends=q>=Q-1
        if k=='trip' and (ends or i in brand) or k=='seize' and ends: return 0
        if k=='void': x+=.8*any(t>=q and a in B[i]['does'] for a,t in veto[i].items())+.8*any(c[2]<0 for c in sec[i])
        if k=='seize' and not any(shut[j] for j in N if j!=i): x*=.6
        if k=='check' and ends: x*=.7
        return x*(.7 if k in hand[i] else 1)            # второй такой же нужен меньше
    def blind_worth(i):                                 # чего ждать от карты вслепую: вся колода без Доски, сброса, своей руки и чужих открытых
        u=collections.Counter({k:P['order_copies'] for k in kinds}); u.subtract(row); u.subtract(burnt); u.subtract(hand[i])
        for j in N:
            if j!=i: u.subtract(hand[j]); u.update(shut[j])
        t=sum(v for v in u.values() if v>0)
        return sum(v*order_worth(i,k) for k,v in u.items() if v>0)/t if t else 0
    def take(i):
        if len(hand[i])>=P['order_hand']: return
        if n>2: refill()
        k=max(row,key=lambda k:(order_worth(i,k),rng.random())) if row else None; seen_by_all=k is not None and order_worth(i,k)>=blind_worth(i)
        if seen_by_all: row.remove(k)
        else: k=draw()
        if k is None: return
        hand[i].append(k); S['взято']+=1
        if not seen_by_all: shut[i].append(k); S['вслепую']+=1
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
    def caught(i,d):                                    # проверка: бросок + папки отчёта сверх первой >= aud; хозяин может отбиться печатью. Чистая 6 — нашли и сейф
        s=d+fake[i]-1; hit=d>=P['aud_sure'] and safe[i]>0
        if d>=P['aud_sure'] and doors[i]: open_safe(i,'проверкой')
        if d==1 or s<P['aud'] or not fake[i]: return hit
        if s==P['aud'] and d<P['aud_sure'] and seals[i]: seals[i]-=1; S['отбились печатью']+=1; return False
        S['поймано приписок']+=1; k=max(1,fake[i]//2); fake[i]-=k; gain(i,-P['found_fee'],'провалы'); return True
    def fake_loss(i,o,s):                               # чего ждать от проверок: хозяин считает по оставшимся кварталам
        t=tot('step',o+s); rest=max(0,Q-1-q)
        return P['k_loss']*(min(5,o)/6*(1+.35*rest)*(t-tot('step',o+s-max(1,o//2))+P['found_fee'] if o else 0)+(1/6+.15*rest if s else 0)*(t-tot('step',o)+P['safe_fee']*s))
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
        taking=kinds and q+1 in P['order_quarters']
        if taking and n==2: burnt.extend(row); row.clear(); refill()   # вдвоём Доску выкладывают заново, а взятое не пополняют
        for i in [(q+h)%n if P['rotate'] else h for h in N]:
            if taking: take(i)                          # до новых дел
            S['ходы']+=1
            for _ in range(P['cards']):                 # открываются карты дел: место напечатано
                c=case(); z=rng.randrange(nz)
                if rng.random()<P['zone_share'] and len(zone[z])<P['zone_cap']: zone[z].append(c)
                else: put(i,c)
            v_=lambda k: veto[i].get(k,-1)>=q
            ap=P['ap']-ap_cut[i]-cut; ap_cut[i]=0; signs=0; used=set(); last=q==Q-1; b=B[i]; does=b['does']; clean=P['pen']
            for j in N:
                if j!=i and doors[j]: S['окон']+=1; S['точно']+=safe[j]==min(P['safe_cap'],doors[j]); S['точно умно']+=safe[j]==seen(i,j)
            played=False; ap0=ap                        # приказ — один за ход
            hold=P['k_keep']*max(0,Q-1-q) if len(hand[i])<P['order_hand'] else 0   # приказ придерживают: чем раньше, тем дороже; рука полна — незачем
            while True:
                if not played and 'trip' in hand[i] and not ap and not last and i not in brand and owe[i] is None:   # «Командировка»: действия кончились, а подпись соседа — ещё нет
                    js=[j for j in {(i+1)%n,(i-1)%n}-{i} if sec[j]]; one=[]
                    for pl,own in [(sec[i],1)]+[(z,0) for z in zone]:
                        for c in pl:
                            left=c[1]-c[2]; x=(val(c)+pb(i,c)) if left==1 else (val(c)+pb(i,c))/left*.8-.5 if own else 0
                            if own and left==1 and clean and P['pen'] and len(sec[i])==P['slack']+1: x+=mar('pen_step',pen[i])+.7*(mar('pen_step',pen[i]+1)-mar('pen_step',0))
                            one.append((x,rng.random(),pl,c))
                    if js and one:
                        x,_,pl,c=max(one,key=lambda o:o[:2]); j=min(js,key=lambda j:(iou_price(i,j),j==max(N,key=lambda k: shown(i,k)),rng.random()))
                        if x-iou_price(i,j)-hold>0:
                            use(i,'trip'); played=True; S['расписки']+=1; S['дал расписку '+st[i]]+=1; S['взял расписку '+st[j]]+=1; owe[i]=(j,q); c[2]+=P['trip_signs']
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
                            opts.append((ev_roll(i,max(0,c[2]),full+P['force_plus'],1.2+max(0,c[2])*1.5+P['court_fee'])-b['margin']-pv,'force',pl,c))
                    th=sorted([c for c in pl if c[1]<=P['meet_thick']],key=lambda c:-val(c)-pb(i,c))[:P['meet_max']]
                    if th and P['dice'] and not quiet and 'meet' in does and 'meet' not in used and not v_('meet'):
                        opts.append((ev_roll(i,sum(max(0,c[2]) for c in th),sum(val(c)+pb(i,c) for c in th),1.2,P['meet_need'])-b['margin']-pv,'meet',pl,th))
                if P['dice'] and not quiet and 'raid' in does and 'raid' not in used and not v_('meet') and ap>=P['raid_ap']:
                    for z in zone:
                        th=sec[i]+z; sg=sum(max(0,c[2]) for c in th)
                        if th: opts.append((ev_roll(i,min(P['raid_signs'],sg),sum(P['raid_val']+(c[1]>=3)*P['raid_thick']+pb(i,c)+(jub if c[1]>=3 else 0) for c in th)+.5*len(sec[i]),P['raid_fee']+1.3+.9*seals[i]+1.5*sg+safe_worth(i),P['raid_need'])-b['margin']-pv,'raid',z,th))
                if 'move' in does and not v_('move'):
                    for j in {(i+1)%na,(i-1)%na}-{i}:
                        if took[j]>=P['host_cap'] or notes and j<n and host[j]=='loner': continue
                        for pl,c in [(sec[i],c) for c in sec[i]]+[(z,c) for z in zone for c in z]:
                            if not legal(c,j): continue
                            fee=1 if j>=n or c[1]>=3 or con[i]>=3 else 0
                            up=max(1,val(c)-P['move_cut'])+pb(i,c)+(.5 if pl is sec[i] else 0)+(mar if last else look)('move_step',con[i])-pv
                            if not played and 'candy' in hand[i]: opts.append((up+max(1,val(c)-P['candy_cut'])-max(1,val(c)-P['move_cut'])-hold-(.9/max(1,n-1) if j<n else 0),'move',j,(pl,c,5)))   # «Конфеты»: печать соседу — из запаса
                            if notes and j<n:          # хозяин решает о плате сам: есть открытые дела — возьмёт подпись, нет — печать; с клеймом — только печать
                                fee=1 if host[j]=='shark' or i in brand and host[j]!='soft' else 0 if host[j]=='soft' else fee
                            if not notes or j>=n:
                                if fee and not seals[i]: continue
                                opts.append((up-fee*.9,'move',j,(pl,c,fee))); continue
                            if not last and i not in brand and owe[i] is None and sec[j]: opts.append((up+val(c)-P['iou_cut']-max(1,val(c)-P['move_cut'])-iou_price(i,j),'move',j,(pl,c,2)))
                            if not fee: opts.append((up,'move',j,(pl,c,0))); continue
                            if seals[i]: opts.append((up-.9,'move',j,(pl,c,1)))
                if P['fakes'] and 'fake' in does and not (last and P['stop']) and 'fake' not in used:
                    now=fake_loss(i,fake[i],safe[i]); up=(mar if last else look)('step',fake[i]+safe[i])-pv
                    opts.append((up-fake_loss(i,fake[i]+1,safe[i])+now,'fake',None,None))
                    if safe[i]<P['safe_cap'] and ap>=P['safe_ap']: opts.append((up-fake_loss(i,fake[i],safe[i]+1)+now-1.3*P['safe_ap'],'hide',None,None))
                if P['counter'] and 'audit' in does and 'audit' not in used and not (last and P['stop']):
                    for j in N:
                        if j==i: continue
                        if fake[j]>=2: opts.append((audit_ev(i,j),'audit',j,None))
                        if doors[j]: opts.append((crack_ev(i,j),'crack',j,None))
                if P['counter'] and 'send' in does and 'send' not in used:
                    for j in {(i+1)%n,(i-1)%n}-{i}:
                        if pen[j]>=2 and (j==top or n==2) and len(sec[j])<=P['slack']:
                            for z in zone:
                                for c in z:
                                    if not legal(c,j): opts.append((c[1]*.6/(1 if n==2 else 1.5)-pv,'send',j,(z,c)))
                if 'check' in hand[i] and not played and not last:   # «Справка о справке» чужому: сорвать вымпел
                    for j in N:
                        if j==i or not(j==top or n==2 or n==3 and pen[j]>=2): continue
                        for c in sec[j]:
                            if c[1]<max(V) and c[2]>=0: opts.append((((P['k_hit']*mar('pen_step',pen[j]) if pen[j]>=1 and len(sec[j])<=2 else 0)-(.3 if c[1]==1 else 0))/(1 if n==2 else 1.5)-hold*.5,'check',j,c))
                if 'void' in hand[i] and not played:    # «Утратило силу»: вето, чужая «Справка» или печать
                    bad=[c for c in sec[i] if c[2]<0]; x=max([dict(force=2,meet=2,move=1.5,sign=2)[k] for k in COURT if v_(k) and k in does] or [0])
                    opts.append((max(x,1.5*bool(bad)+(.5*mar('pen_step',pen[i]) if bad and clean else 0),.9*(seals[i]<P['seal_cap'] and not any(v_(k) for k in COURT)))-hold,'void',None,bad[0] if bad and not x else None))
                if 'seize' in hand[i] and not played and not last:   # «Выемка»: какой приказ — узнает потом, ждёт средний
                    for j in N:
                        if j!=i and shut[j]: opts.append((.7*blind_worth(i)+1.2*(1 if n==2 else (2 if j==top else 1)/(n-1))-.9/max(1,n-1)-hold,'seize',j,None))
                if notes and due(i) and not cheats(i):  # долг: подпись на любом открытом деле кредитора, баллы — ему
                    k=owe[i][0]
                    for c in sec[k]: opts.append((breach(i)-(.5+(c[1]-c[2]==1)*.5*val(c))/max(1,n-1),'pay',sec[k],c))
                if b['love']: opts=[(o[0]+b['love'].get('fake' if o[1]=='hide' else o[1],0),)+o[1:] for o in opts]
                plain=('sign','check','pay','void','seize')   # не особые
                more=not played and 'back' in hand[i] and len(used)==P['special'] and not used&{'fake','hide'}   # «Задним числом»: ещё одно особое, другого вида и не приписка; без него карты не играют
                over=used|{'fake','hide'}|({'audit','crack'} if used&{'audit','crack'} else set())   # кляуза на отчёт и на сейф — один вид
                if more: opts=[(o[0]-hold-(P['back_fee']+P['k_back'])-b['love'].get(o[1],0),)+o[1:] if o[1] not in plain else o for o in opts if not (o[1] in over or o[1]=='move' and o[3][2]==5)]
                opts=[o for o in opts if o[0]>0 and (ap>0 or o[1] in ('fake','check','void','seize')) and (o[1] in plain or len(used)<P['special'] or more)]
                if not opts: break
                o=rng.choice(opts) if rng.random()<SLIP.get(st[i],0) else max(opts,key=lambda o:(o[0],rng.random()))
                _,a,pl,c=o
                if not played and 'check' in hand[i] and len(used)<P['special']:   # «Справка» себе: дело участка, которое сейчас закроется не бумагой, — толще и дороже
                    x=c if a=='force' else c[1] if a=='move' and c[2] not in (0,5) else None
                    if x and any(x is y for y in sec[i]) and x[1]<max(V) and (x[1]==2 or q>=Q-2): use(i,'check'); played=True; S['справка себе']+=1; x[1]+=P['check_signs']; continue
                if a=='check': use(i,'check'); played=True; c[2]-=P['check_signs']; continue
                if a=='void':
                    use(i,'void'); played=True
                    if c: c[2]+=P['check_signs']
                    elif any(v_(k) for k in COURT): veto[i].clear()
                    else: seals[i]=min(P['seal_cap'],seals[i]+P['void_seals'])
                    continue
                if a=='seize':
                    use(i,'seize'); played=True; k=shut[pl].pop(rng.randrange(len(shut[pl]))); hand[pl].remove(k)
                    hand[i].append(k); shut[i].append(k); seals[pl]=min(P['seal_cap'],seals[pl]+P['seize_seals']); continue
                ap-=P['safe_ap'] if a=='hide' else P['raid_ap'] if a=='raid' else a!='fake'; S['действия']+=1
                if a=='pay':
                    k=owe[i][0]; owe[i]=None; S['расписок исполнено']+=1; c[2]+=1
                    if c[2]>=c[1]: pl.remove(c); close(k,c,val(c)+(jub if c[1]>=3 else 0),'бумагой')
                    continue
                if a=='sign':
                    c[2]+=1; signs+=1
                    if c[2]>=c[1]: pl.remove(c); close(i,c,val(c)+(jub if c[1]>=3 else 0),'бумагой')
                    continue
                if len(used)>=P['special']: use(i,'back'); played=True; gain(i,-P['back_fee'],'приказы')
                used.add(a)
                if a=='audit':
                    S['кляузы']+=1; ok=caught(pl,rng.randint(1,6)); S['броски']+=1; gain(i,P['hunter'] if ok else -P['hunter_fee'],'кляузы'); continue
                if a=='crack':
                    S['жалобы на сейф']+=1; ok,_=roll(i,0,P['safe_need'])
                    if ok:
                        found=safe[pl]; open_safe(pl,'кляузой')
                        if found: gain(i,P['safe_gain']*found,'кляузы'); continue
                        gain(pl,P['sorry'],'кляузы'); S['извинения']+=1
                    gain(i,-P['hunter_fee'],'кляузы'); continue
                clean=False                             # вымпел — только за ход на одной бумаге
                if a=='force':
                    S['выезды']+=1; ok,d=roll(i,max(0,c[2]))
                    if ok: pl.remove(c); close(i,c,val(c)+P['force_plus']+(jub if c[1]>=3 else 0),'выездом')
                    else:
                        S['суды']+=1; veto[i][rng.choice(COURT)]=q+(P['veto_lost'] if d==1 else P['veto']); c[2]=0; gain(i,-P['court_fee'],'провалы')
                        if d==1: pl.remove(c); S['зверь выиграл дело']+=1
                elif a=='meet':
                    S['собрания']+=1; ok,d=roll(i,sum(max(0,x[2]) for x in c),P['meet_need'])
                    if ok:
                        for x in c: pl.remove(x); close(i,x,val(x),'собранием')
                    else: cons(i,c[0])
                elif a=='raid':
                    S['самовывозы']+=1; ok,d=roll(i,min(P['raid_signs'],sum(max(0,x[2]) for x in c)),P['raid_need'])
                    if ok:
                        S['самовывозы удачные']+=1; sec[i].clear(); pl.clear()
                        for x in c: close(i,x,P['raid_val']+(x[1]>=3)*P['raid_thick']+(jub if x[1]>=3 else 0),'самовывозом')
                    else:                               # вынесли сам отдел: баллы, все печати, подписи, стул начальника — и сейф
                        gain(i,-P['raid_fee'],'провалы'); seals[i]=0; ap_cut[i]+=P['raid_cut']
                        for x in c: x[2]=0
                        if doors[i]: open_safe(i,'самовывозом')
                elif a=='fake': fake[i]+=1; S['приписки']+=1
                elif a=='hide':
                    doors[i]+=1; S['двери']+=1          # что положил, знает только сам
                    k=int(rng.random()>=P['k_bluff'])
                    safe[i]+=k; S['в сейф']+=k; S['обманов']+=not k
                elif a=='send': z,x=c; z.remove(x); sec[pl].append(x); S['переслано соседу']+=1
                else:                                   # переселение
                    z,x,fee=c; z.remove(x); took[pl]+=1; con[i]+=1; close(i,x,val(x)-P['iou_cut'] if fee==2 else max(1,val(x)-P['candy_cut' if fee==5 else 'move_cut']),'переселением')
                    if fee==5: use(i,'candy'); played=True
                    if pl<n:
                        x[2]=0; res[pl].append(x); gain(pl,P['host_gain'],'хозяину')
                        if fee==2: owe[i]=(pl,q); S['расписки']+=1; S['взял расписку '+st[pl]]+=1; S['дал расписку '+st[i]]+=1
                        elif fee==5: seals[pl]=min(P['seal_cap'],seals[pl]+P['candy_seals'])
                        elif fee: seals[i]-=1; seals[pl]=min(P['seal_cap'],seals[pl]+1); S['печать хозяину']+=1
                    elif fee!=5: seals[i]-=1
            if notes and due(i):
                if not sec[owe[i][0]]: owe[i]=None; S['подписывать нечего']+=1
                elif not ap0: owe[i]=(owe[i][0],q)      # без единого действия срок переносится
                else: sue(i)
            if clean and len(sec[i])<=P['slack']: gain(i,mar('pen_step',pen[i]),'вымпелы'); pen[i]+=1; S['вымпелы']+=1
            else: pen[i]=0
            S['сгорело']+=last*len(hand[i])
        lead.append(max(N,key=lambda j: shown(j,j)))
    for i in N:
        gain(i,-P['left']*len(sec[i]),'хвосты'); gain(i,P['seal_end']*min(P['end_seals'],seals[i]),'печати')
        gain(i,tot('step',fake[i]+safe[i]),'приписки'); gain(i,tot('move_step',con[i]),'договоры')
    key=[(pts[i] if P['goal']=='points' else 0,cnt[i],seals[i],rng.random()) for i in N]
    w=max(N,key=lambda i:key[i]); r=sorted(pts)
    S['лидер середины выиграл']=int(lead[(Q-1)//2]==w); S['больше всех выслал и выиграл']=int(cnt[w]==max(cnt)); S['отрыв']=r[-1]-r[-2]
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
def minutes(S,n,N): return (S['ходы']*15+S['действия']*9+S['броски']*6+S['переселением']*15+S['расписки']*6+S['иски']*10+sum(S['сыграно '+k] for k in ORDERS)*8+S['взято']*5)/N/60+P['quarters'][n]/2

# Эталон: числа правил, колоды и доли побед. Файлов два: без приказов и с ними — игра сверяется с обоими. trial — проба: столько партий на стол, файлы целы.
def etalon(trial=0):
    N=trial or 6000
    F=['paper','risk','trade','faker']; M='mixed'
    tables=[F,F+[M],F+[M,M],F+[M,'careful'],F[:3],['paper','risk','faker'],['paper','trade','faker'],['risk','trade','faker'],['paper','risk'],['paper','trade'],['paper','faker'],['risk','trade'],['risk','faker'],['trade','faker'],
            [M,'novice'],[M,'novice','novice','novice'],['paper',M,M,M],['trade',M,M,M]]+[[M]*n for n in range(2,7)]
    files=(('etalon.json',False),('etalon-karty.json',True))
    with multiprocessing.Pool() as pool: done=pool.starmap(deal_run,[(st,N,dict(orders=orders),7) for _,orders in files for st in tables],chunksize=1)
    for name,orders in files:
        out=[]; print(name,flush=True)
        for st,(wins,pts,S,_) in zip(tables,done[len(tables)*orders:]):
            out.append(dict(bots=st,wins={k:round(v,3) for k,v in wins.items()},points={k:round(v,1) for k,v in pts.items()},
                            perGame={RU:round(S[RU]/N,2) for RU in ('выслано','бумагой','выезды','собранием','переселением','приписки','поймано приписок','собрания','самовывозы','самовывозы удачные','самовывозом','двери','в сейф','вскрыто сейфов','кляузы','жалобы на сейф','вымпелы','суды','переслано соседу','ввязались','расписки','расписок исполнено','подписывать нечего','иски')}))
            if orders: out[-1]['orders']=dict(taken=round(S['взято']/N,2),blind=round(S['вслепую']/S['взято'],3),played={k:round(S['сыграно '+k]/N,2) for k in ORDERS},burnt=round(S['сгорело']/N,2))
            print(st,out[-1]['wins'],*([out[-1]['orders']] if orders else []),flush=True)
        if trial: continue
        data=dict(games=N,rules=dict(P,orders=orders),events=dict(collections.Counter(map(str,EVENTS))),consequences=dict(collections.Counter(CONS)),court=COURT,penalty=PENALTY)
        if orders: data.update(order_deck={k:P['order_copies'] for k in ORDERS},order_worth=ORDER_WORTH)
        with open(os.path.join(os.path.dirname(os.path.abspath(__file__)),name),'w',encoding='utf-8',newline='\n') as f: json.dump(dict(data,tables=out),f,ensure_ascii=False,indent=1); f.write('\n')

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
    F=['paper','risk','trade','faker']; M='mixed'; seeds=(7,11); before=dict(notes=False); now={}
    def table(jobs):                                    # (подпись, стол, чем правила отличаются): доли — по двум зёрнам
        with multiprocessing.Pool(2) as pool: done=pool.starmap(deal_run,[(st,N,D,seed) for _,st,D in jobs for seed in seeds],chunksize=1)
        for (name,st,D),a,b in zip(jobs,done[::2],done[1::2]):
            S=a[2]; print(f"{name}: "+', '.join(f"{RUS[k]} {a[0][k]*100:.0f}/{b[0][k]*100:.0f}" for k in dict.fromkeys(st))+f" | {minutes(S,len(st),N):.1f} мин; "+', '.join(f"{k} {S[k]/N:.2f}" for k in ('переселением','расписки','расписок исполнено','подписывать нечего','иски') if S[k]),flush=True)
    tables=[F,F+[M],F+[M,M],F[:3],['paper','risk','faker'],['paper','trade','faker'],['risk','trade','faker'],['paper','trade'],['risk','trade'],['trade','faker'],[M,'novice']]+[[M]*n for n in range(2,7)]
    if part=='tables': table([(w,st,D) for st in tables for w,D in (('было ',before),('стало',now))])
    for name,who in (('tactics',('honest','cheat','late','debtor','fox')),('hosts',('shark','soft','loner','cheat_trade'))):
        if part==name: table([(f'{n}, честная {100/n:.0f}',[x]+[M]*(n-1),now) for x in who for n in range(2,7)])
    if part=='party':
        with multiprocessing.Pool(2) as pool:
            for line in pool.starmap(party,[(n,N,seed,me) for me in ('honest','cheat') for n in range(2,7) for seed in seeds],chunksize=1): print(line)

if __name__=='__main__' and '--dogovor' in sys.argv:
    part,N,*_=sys.argv[sys.argv.index('--dogovor')+1:]+[None]*2; dogovor(int(N or 3000),part or 'tables')
elif __name__=='__main__' and '--etalon' in sys.argv: a=sys.argv[-1]; etalon(int(a) if a.isdigit() else 0)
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
