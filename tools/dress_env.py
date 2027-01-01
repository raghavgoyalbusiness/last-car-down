# Scanned props for each corridor variant (CC0, Poly Haven). Runs inside build_env.py (exec), after meshes are made.
S=lambda k:Matrix.Scale(k,4)
if VAR=='residential':
    prop('trashbag',T((-.76,5.25,.0))@R(.6,'Z')@S(.92)); prop('cardboard_box_01',T((.74,6.55,.0))@R(.35,'Z'),dec=.14)
    prop('plastic_monobloc_chair_01',T((-.62,8.35,.335))@R(1.9,'Z')@R(math.radians(97),'X'))
    prop('power_box_01',T((-HW+.05,4.55,1.45))@R(math.pi/2,'Z'),only='power_box_01_box',dec=.3)
if VAR=='laundry':
    prop('wicker_basket_01',T((.78,3.4,.0))@R(.4,'Z'),dec=.35); prop('plastic_crate_01',T((-.82,11.25,.0))@R(.15,'Z'),dec=.5)
    prop('bleach_bottle',T((-HW+.32,7.3,.86))@R(1.2,'Z')); prop('plastic_bottle_gallon',T((-HW+.24,9.6,.86))@R(.4,'Z'),dec=.3)
    prop('WetFloorSign_01',T((.55,2.15,0))@R(2.5,'Z'),dec=.5); prop('plastic_monobloc_chair_01',T((.72,10.9,0))@R(-1.9,'Z'))
    prop('cardboard_box_01',T((.80,12.4,.0))@R(-.3,'Z')@S(.8),dec=.14)
if VAR=='flooded':
    w=WATER
    prop('WetFloorSign_01',T((.45,3.1,w-.02))@R(.9,'Z')@R(math.radians(92),'Y'),dec=.5); prop('plastic_bottle_gallon',T((-.55,5.9,w-.08))@R(1.1,'Z')@R(math.radians(80),'X'),dec=.3)
    prop('bleach_bottle',T((.62,8.8,w-.05))@R(2.,'Z')@R(math.radians(84),'X')); prop('cardboard_box_01',T((.72,6.4,-.03))@R(.5,'Z')@R(.12,'X'),dec=.14)
    prop('plastic_monobloc_chair_01',T((-.58,10.2,.335))@R(1.2,'Z')@R(math.radians(97),'X')); prop('rubber_boots',T((-.82,2.6,0))@R(.7,'Z'),dec=.5)
    prop('trashbag',T((.7,11.9,-.04))@R(1.7,'Z')@S(.9)); prop('power_box_01',T((-HW+.05,4.55,1.45))@R(math.pi/2,'Z'),only='power_box_01_box',dec=.3)
if VAR=='burned':
    prop('power_box_01',T((-HW+.05,4.55,1.45))@R(math.pi/2,'Z'),only='power_box_01_box',dec=.3)
    prop('korean_fire_extinguisher_01',T((.62,5.6,.09))@R(1.3,'Z')@R(math.radians(90),'X'),dec=.5); prop('metal_jerrycan',T((-.78,3.2,0))@R(.4,'Z'),dec=.5)
    prop('painted_wooden_chair_01',T((-.55,11.6,.22))@R(2.3,'Z')@R(math.radians(80),'Y'),dec=.4)
