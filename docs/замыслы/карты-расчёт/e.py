from t import *
P=dict(ban2=('fake','hide'),trip='loan',when=(1,),cardset=('back','trip','check'))
if __name__=='__main__':
    part=sys.argv[1]
    if part=='tables':
        T=[F,F+[M],F+[M,M],F[:3],['paper','risk','faker'],['paper','trade','faker'],['risk','trade','faker']]
        jobs([(w,st,D) for st in T for w,D in (('было',{}),('стало',P))],1500)
    if part=='tables2':
        T=[['paper','risk'],['paper','trade'],['paper','faker'],['risk','trade'],['risk','faker'],['trade','faker'],[M,'novice']]+[[M]*n for n in range(2,7)]
        jobs([(w,st,D) for st in T for w,D in (('было',{}),('стало',P))],1300)
    if part=='tac':
        for x in sys.argv[2].split(','):
            js=[(f'{n}',[x]+[M]*(n-1),P) for n in (2,3,4,5,6)]
            with mp.Pool(2) as p: d=p.starmap(h.deal_run,[(st,int(sys.argv[3]),D,s) for _,st,D in js for s in (7,11)],chunksize=1)
            print(f'{h.RUS[x]:<24}',' | '.join('%.0f / %.0f'%(d[2*k][0][x]*100,d[2*k+1][0][x]*100) for k in range(5)),flush=True)
