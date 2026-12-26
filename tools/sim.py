# «Отдел убытия» — расчёт правил, эталон чисел (docs/Правила.md): карты дел, действия, кубик, события, суд, четыре пути к победе.
#   python3 tools/sim.py            — все таблицы концепта, около минуты
#   python3 tools/sim.py --etalon   — tools/etalon.json, с ним сверяются правила игры (npm run etalon)
# От расчёта концепта — два ключа, оба по умолчанию как в концепте: notes (расписки, этап 2) и deck (события колодой без возврата).
import json, os, random, collections, sys, time
HAB=6
P=dict(bans=2, ap=3, cards=2, zone_share=.45, zone_cap=2, start=2, seal0=1, seal_inc=1, seal_cap=4, seal_end=1, max_seals=1,
       val={1:2,2:3,3:5,4:5}, thick=(1,2,2,3,3), need=5, plan_need=2, plan_bonus=3, force_plus=3, court_fee=1, cons_fee=0,
       move_val=1, move_cut=2, host_gain=1, host_cap=1, left=1, pen=True, fakes=True, stop=1, meet_max=2, meet_thick=2,
       step=(2,5,8,10,11), pen_step=(0,3,5,7,8), move_step=(0,0,1,2,3), found_fee=1, hunter=2, aud=6, slack=1, burn=0,
       special=1, rotate=True, notes=True, deck=False, goal='points', dice=True, events=True, counter=True,
       quarters={2:8,3:7,4:7,5:6,6:6}, zones={2:2,3:3,4:3,5:4,6:5}, auto={2:1})
# что бот делает сам (хозяином при переселении соглашается быть любой); margin — запас выгоды, без которого не бросает
A=lambda *a,margin=0,**k:dict(does=set(a),margin=margin,love=k)       # love — верность своему пути
BOTS=dict(paper=A('sign','send','audit'), risk=A('sign','force','meet','event','audit',margin=-.3,force=2,meet=2), trade=A('sign','move','event','send','audit',margin=.5,move=4), faker=A('sign','fake','event','audit',margin=.5,fake=9),
          careful=A('sign','move','force','event','send','audit',margin=.7), mixed=A('sign','move','force','meet','event','fake','send','audit'))
BOTS['cheat']=BOTS['novice']=BOTS['blind']=BOTS['mixed']
SLIP=dict(novice=.5,blind=1)                             # доля ходов наугад
RUS=dict(paper='бумажный',risk='рисковый',trade='торговец',faker='приписчик',careful='осторожный',mixed='смешанный',cheat='кидала',novice='новичок',blind='наугад')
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
    pen=[0]*n; con=[0]*n; fake=[0]*n                    # чистых кварталов подряд, договоры, папки приписок
    veto=[dict() for _ in N]; ap_cut=[0]*n; debts=[]; black=set(); S=collections.Counter(); src=collections.Counter(); lead=[]
    mar=lambda t,k: P[t][min(k,len(P[t])-1)]             # сколько даёт следующая ступень лестницы
    tot=lambda t,k: sum(mar(t,x) for x in range(k))
    look=lambda t,k: (mar(t,k)+mar(t,k+1))/2
    shown=lambda i: pts[i]+tot('step',fake[i])+tot('move_step',con[i])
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
        if k=='m1' or (k=='seal' and not seals[i]) or (k=='thick' and not c): gain(i,-1,'провалы')
        elif k=='m2': gain(i,-2,'провалы')
        elif k=='seal': seals[i]-=1
        elif k=='thick': c[1]=min(4,c[1]+1)
        elif k=='ap': ap_cut[i]+=1
        elif k=='neigh': gain(i,-1,'провалы'); gain((i+1)%n,1,'провалы')
    def roll(i,bonus):                                  # чистая 1 — всегда провал; недостающее можно докупить печатью
        d=rng.randint(1,6); S['броски']+=1; lack=P['need']-bonus-d
        if d==1 or lack>min(seals[i],P['max_seals']): return 0,d
        S['удач']+=1
        if lack>0: seals[i]-=lack; S['куплено печатью']+=1
        return 1,d
    def ev_roll(i,bonus,win,lose):
        e=0
        for d in range(1,7):
            lack=max(0,P['need']-bonus-d); e+= -lose if d==1 or lack>min(seals[i],P['max_seals']) else win-lack*.9
        return e/6
    def caught(i,d):                                    # ревизия: бросок + папки сверх первой >= aud; хозяин папок может отбиться печатью
        s=d+fake[i]-1
        if d==1 or s<P['aud']: return False
        if s==P['aud'] and d!=6 and seals[i]: seals[i]-=1; S['отбились печатью']+=1; return False
        S['поймано приписок']+=1; k=max(1,(fake[i]+P['burn'])//2); fake[i]-=k; gain(i,-P['found_fee'],'провалы'); return True
    pb=lambda i,c: P['plan_bonus']/P['plan_need'] if plan[i] in c[0] else 0
    val=lambda c: V[c[1]]
    deck=rng.sample(EVENTS,Q) if P['deck'] else [rng.choice(EVENTS) for _ in range(Q)]
    for q in range(Q):
        ev=deck[q] if P['events'] else 'none'; ev='revision' if P['stop'] and q==Q-1 else ev; jub=0; quiet=False; cut=0
        for (d,c) in debts:                             # расписки: честный платит, кидала — нет
            if st[d]!='cheat' and seals[d]>0: seals[d]-=1; seals[c]=min(P['seal_cap'],seals[c]+1)
            else:
                gain(d,-2,'иски'); gain(c,1,'иски'); S['иски']+=1; seals[d]=max(0,seals[d]-1)
                if st[d]=='cheat': black.add(d)
        debts=[]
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
                if fake[i]: caught(i,rng.randint(1,6))
        elif ev=='quiet': quiet=True
        elif ev=='blank': seals=[min(P['seal_cap'],s+1) for s in seals]
        elif ev=='short': cut=1
        elif ev=='amnesty': max(zone,key=len).clear()
        elif ev=='jubilee': jub=1
        elif ev!='none' and P['dice']:
            for i in N:
                go='event' in B[i]['does'] and ev_roll(i,0,ev[1],ev[2])>=B[i]['margin']*.7
                if rng.random()<SLIP.get(st[i],0): go=rng.random()<.5
                if go: S['ввязались']+=1; ok,_=roll(i,0); gain(i,ev[1] if ok else -ev[2],'события')
        took=[0]*na
        for i in [(q+h)%n if P['rotate'] else h for h in N]:
            S['ходы']+=1
            for _ in range(P['cards']):                 # открываются карты дел: место напечатано
                c=case(); z=rng.randrange(nz)
                if rng.random()<P['zone_share'] and len(zone[z])<P['zone_cap']: zone[z].append(c)
                else: put(i,c)
            v_=lambda k: veto[i].get(k,-1)>=q
            ap=P['ap']-ap_cut[i]-cut; ap_cut[i]=0; signs=0; used=set(); last=q==Q-1; b=B[i]; does=b['does']; clean=P['pen']
            while True:
                opts=[]; need=sum(sorted(c[1]-c[2] for c in sec[i])[:max(0,len(sec[i])-P['slack'])])
                pv=mar('pen_step',pen[i]) if clean and need<=ap and not v_('sign') else 0   # вымпел ещё достижим
                if pv and not last: pv+=.7*(mar('pen_step',pen[i]+1)-mar('pen_step',0))   # оборвать серию — потерять и следующие ступени
                top=max(N,key=shown)
                for pl,own in [(sec[i],1)]+[(z,0) for z in zone]:
                    for c in pl:
                        full=val(c)+pb(i,c)+(jub if c[1]>=3 else 0)+(.5 if own else 0); r=c[1]-c[2]
                        if not (v_('sign') and signs>=1):
                            disc=1 if r<=ap or not ap else 0 if last else (.8 if own else .3)
                            opts.append((full/r*disc+(pv/need if own and need else 0)-(pv if not own and need+1>ap else 0),'sign',pl,c))
                        if P['dice'] and not quiet and 'force' in does and 'force' not in used and not v_('force') and r>1:
                            opts.append((ev_roll(i,c[2],full+P['force_plus'],1.2+c[2]*1.5+P['court_fee'])-b['margin']-pv,'force',pl,c))
                    th=sorted([c for c in pl if c[1]<=P['meet_thick']],key=lambda c:-val(c)-pb(i,c))[:P['meet_max']]
                    if th and P['dice'] and not quiet and 'meet' in does and 'meet' not in used and not v_('meet'):
                        opts.append((ev_roll(i,0,sum(val(c)+pb(i,c) for c in th),1.2)-b['margin']-pv,'meet',pl,th))
                if 'move' in does and not v_('move') and i not in black:
                    for j in {(i+1)%na,(i-1)%na}-{i}:
                        if took[j]>=P['host_cap'] or j in black: continue
                        for pl,c in [(sec[i],c) for c in sec[i]]+[(z,c) for z in zone for c in z]:
                            if not legal(c,j): continue
                            fee=1 if j>=n or c[1]>=3 or con[i]>=3 else 0
                            if fee and not seals[i] and (j>=n or last or not P['notes']): continue
                            opts.append((max(1,val(c)-P['move_cut'])+pb(i,c)+(.5 if pl is sec[i] else 0)-fee*.9+(mar if last else look)('move_step',con[i])-pv,'move',j,(pl,c,fee)))
                if P['fakes'] and 'fake' in does and not (last and P['stop']) and 'fake' not in used:
                    k=fake[i]; risk=.13+.05*k
                    opts.append(((mar if last else look)('step',k)-(0 if last else (risk+(.17+.12*k if q>=Q-2 else .04*k))*(tot('step',k)/2+2))-pv,'fake',None,None))
                if P['counter'] and 'audit' in does and 'audit' not in used and not (last and P['stop']):
                    for j in N:
                        if j!=i and fake[j]>=2:
                            p=min(5,max(1,6+fake[j]-P['aud']))/6; p-= (1/6 if seals[j] else 0)
                            harm=(tot('step',fake[j])-tot('step',fake[j]//2)+P['found_fee'])/(1 if n==2 else 2 if j==top else n)
                            opts.append((p*(P['hunter']+harm)-(1-p)*1,'audit',j,None))
                if P['counter'] and 'send' in does and 'send' not in used:
                    for j in {(i+1)%n,(i-1)%n}-{i}:
                        if pen[j]>=2 and (j==top or n==2) and len(sec[j])<=P['slack']:
                            for z in zone:
                                for c in z:
                                    if not legal(c,j): opts.append((c[1]*.6/(1 if n==2 else 1.5)-pv,'send',j,(z,c)))
                if b['love']: opts=[(o[0]+b['love'].get(o[1],0),)+o[1:] for o in opts]
                opts=[o for o in opts if o[0]>0 and (ap>0 or o[1]=='fake') and (o[1]=='sign' or len(used)<P['special'])]
                if not opts: break
                o=rng.choice(opts) if rng.random()<SLIP.get(st[i],0) else max(opts,key=lambda o:(o[0],rng.random()))
                _,a,pl,c=o; ap-=a!='fake'; S['действия']+=1
                if a=='sign':
                    c[2]+=1; signs+=1
                    if c[2]>=c[1]: pl.remove(c); close(i,c,val(c)+(jub if c[1]>=3 else 0),'бумагой')
                    continue
                used.add(a)
                if a=='audit':
                    S['кляузы']+=1; ok=caught(pl,rng.randint(1,6)); S['броски']+=1; gain(i,P['hunter'] if ok else -1,'кляузы'); continue
                clean=False                             # вымпел — только за ход на одной бумаге
                if a=='force':
                    S['выезды']+=1; ok,d=roll(i,c[2])
                    if ok: pl.remove(c); close(i,c,val(c)+P['force_plus']+(jub if c[1]>=3 else 0),'выездом')
                    else:
                        S['суды']+=1; veto[i][rng.choice(COURT)]=q+(2 if d==1 else 1); c[2]=0; gain(i,-P['court_fee'],'провалы')
                        if d==1: pl.remove(c); S['зверь выиграл дело']+=1
                elif a=='meet':
                    S['собрания']+=1; ok,d=roll(i,0)
                    if ok:
                        for x in c: pl.remove(x); close(i,x,val(x),'собранием')
                    else: cons(i,c[0])
                elif a=='fake': fake[i]+=1; S['приписки']+=1
                elif a=='send': z,x=c; z.remove(x); sec[pl].append(x); S['переслано соседу']+=1
                else:                                   # переселение
                    z,x,fee=c; z.remove(x); took[pl]+=1; con[i]+=1; close(i,x,max(1,val(x)-P['move_cut']),'переселением')
                    if pl<n:
                        x[2]=0; res[pl].append(x); gain(pl,P['host_gain'],'хозяину')
                        if fee:
                            if st[i]=='cheat' or not seals[i]: debts.append((i,pl)); S['расписки']+=1
                            else: seals[i]-=1; seals[pl]=min(P['seal_cap'],seals[pl]+1)
                    else: seals[i]-=1
            if clean and len(sec[i])<=P['slack']: gain(i,mar('pen_step',pen[i]),'вымпелы'); pen[i]+=1; S['вымпелы']+=1
            else: pen[i]=0
        lead.append(max(N,key=shown))
    for (d,c) in debts: gain(d,-2,'иски'); gain(c,1,'иски')
    for i in N:
        gain(i,-P['left']*len(sec[i]),'хвосты'); gain(i,P['seal_end']*min(3,seals[i]),'печати')
        gain(i,tot('step',fake[i]),'приписки'); gain(i,tot('move_step',con[i]),'договоры')
    key=[(pts[i] if P['goal']=='points' else 0,cnt[i],seals[i],rng.random()) for i in N]
    w=max(N,key=lambda i:key[i]); r=sorted(pts)
    S['лидер середины выиграл']=int(lead[(Q-1)//2]==w); S['больше всех выслал и выиграл']=int(cnt[w]==max(cnt)); S['отрыв']=r[-1]-r[-2]
    S['сумма']=sum(pts); S['выслано']=sum(cnt)
    return w,pts,S,src

def run(st,N=500,P=P,label='',full=False,quiet=False):
    rng=random.Random(7); n=len(st); w=collections.Counter(); seat=[0]*n; S=collections.Counter(); src=collections.Counter(); pt=collections.Counter()
    for _ in range(N):
        s=list(st); rng.shuffle(s); a,pts,x,y=game(s,rng,P); w[s[a]]+=1; seat[a]+=1; S.update(x)
        for k,v in y.items(): src[k]+=v
        for i in range(n): pt[s[i]]+=pts[i]
    c=collections.Counter(st); r={k:w[k]/N/c[k] for k in c}
    if quiet: return r,{k:pt[k]/N/c[k] for k in c},S,{k:{b:round(v/N/c[k],1) for (a,b),v in src.items() if a==k} for k in c}
    print(f"{label or n}: честная доля {1/n:.0%} | "+', '.join(f"{RUS[k]}{'×%d'%c[k] if c[k]>1 else ''} {r[k]:.0%} ({pt[k]/N/c[k]:.0f} б.)" for k in c))
    if full:
        sec=S['ходы']/N*15+S['действия']/N*9+S['броски']/N*6+S['переселением']/N*15+P['quarters'][n]*30
        print('   места:',' '.join(f'{x/N:.0%}' for x in seat),'| за партию:',', '.join(f'{k} {v/N:.1f}' for k,v in S.items()))
        print('   откуда баллы:',', '.join(f"{k} {sum(v for (a,b),v in src.items() if b==k)/S['сумма']:.0%}" for k in dict.fromkeys(b for a,b in src)),f'| длина ≈ {sec/60:.0f} мин')
    return r,S,seat

# Эталон первого этапа: расписок ещё нет, события — колодой. Числа правил и доли побед — одним файлом.
def etalon(N=6000):
    E=dict(P,notes=False,deck=True); F=['paper','risk','trade','faker']; M='mixed'
    tables=[F,F+[M],F+[M,M],F+[M,'careful'],F[:3],['paper','risk','faker'],['paper','trade','faker'],['risk','trade','faker'],['paper','risk'],['paper','trade'],['paper','faker'],['risk','trade'],['risk','faker'],['trade','faker'],
            [M,'novice'],[M,'novice','novice','novice'],['paper',M,M,M],['trade',M,M,M]]+[[M]*n for n in range(2,7)]
    out=[]
    for st in tables:
        wins,pts,S,_=run(st,N=N,P=E,quiet=True)
        out.append(dict(bots=st,wins={k:round(v,3) for k,v in wins.items()},points={k:round(v,1) for k,v in pts.items()},
                        perGame={RU:round(S[RU]/N,2) for RU in ('выслано','бумагой','выезды','собранием','переселением','приписки','поймано приписок','кляузы','вымпелы','суды','переслано соседу','ввязались')}))
        print(out[-1]['bots'],out[-1]['wins'],flush=True)
    data=dict(games=N,rules=E,events=dict(collections.Counter(map(str,EVENTS))),consequences=dict(collections.Counter(CONS)),court=COURT,tables=out)
    path=os.path.join(os.path.dirname(os.path.abspath(__file__)),'etalon.json')
    with open(path,'w',encoding='utf-8',newline='\n') as f: json.dump(data,f,ensure_ascii=False,indent=1); f.write('\n')

if __name__=='__main__' and '--etalon' in sys.argv: etalon()
elif __name__=='__main__':
    t0=time.time(); M='mixed'; F=['paper','risk','trade','faker']; mix=lambda **k:dict(P,**k)
    print('== Четыре пути за одним столом'); run(F,N=2000,full=True)
    x=run(F,quiet=True)[3]; print('   среднее на игрока:')
    for k in F: print('   ',RUS[k],x[k])
    run(F+[M]); run(F+[M,M]); run(F+[M,'careful'])
    print('== Втроём и вдвоём')
    for st in (F[:3],['paper','risk','faker'],['paper','trade','faker'],['risk','trade','faker'],['paper','risk'],['paper','trade'],['paper','faker'],['risk','trade'],['risk','faker'],['trade','faker'],[M,'paper'],[M,'risk'],[M,'trade'],[M,'faker']): run(st,N=500)
    print('== Один против трёх смешанных'); [run([k]+[M]*3) for k in F+['careful','cheat']]
    print('== Стол из одних смешанных: места, длина'); [run([M]*n,N=700,full=True,label=f'{n} смешанных') for n in range(2,7)]
    print('== Удача: смешанный против новичков (половина ходов наугад) и «наугад»'); [run([M]+['novice']*k) for k in (1,2,3,5)]; run([M,'blind']); run(['paper','novice']); run([M,'novice'],P=mix(dice=False,events=False),label='без бросков и событий')
    print('== Проверка правил'); run(F,P=mix(goal='count'),label='победа по числу высланных'); run(F,P=mix(counter=False),label='соперники не мешают'); run(F+[M],P=mix(special=9),label='особых действий сколько угодно')
    run([M]*4,P=mix(rotate=False),label='первый игрок не меняется',full=True); run([M]*4,P=mix(stop=0),label='без годовой сверки: приписки и кляузы до конца',full=True); run([M]*2,P=mix(auto={}),label='вдвоём без автомата',full=True)
    print(f'время {time.time()-t0:.0f} с')
