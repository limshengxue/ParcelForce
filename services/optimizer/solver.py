"""VRPTW: legacy RoutingModel for static travel; CP-SAT circuits for route-history incidents.
Fixed reports carry encounter state along the selected route, not through a static arc matrix.
Next.js remains the authoritative scorer for full D/C/G/R and delivery status."""
import math
from ortools.constraint_solver import pywrapcp, routing_enums_pb2
from ortools.sat.python import cp_model

S = 100  # RM -> integer cents
TIME = 1_000_000  # micro-minutes; preserve sub-minute provider delays and fractional travel


def _route_cost(p, v, route):
    node, t, load, cost, seen = v, p.get("starts", [0] * p["m"])[v], 0, 0.0, set()
    for pair_index, (pickup, delivery) in enumerate(p.get("pairs", [])):
        a = route.index(pickup) if pickup in route else -1
        b = route.index(delivery) if delivery in route else -1
        if p.get("pickupOwners", [-1] * len(p.get("pairs", [])))[pair_index] == v:
            if a >= 0:
                return math.inf
            continue
        if (a < 0) != (b < 0) or b >= 0 and a >= b:
            return math.inf
    for i in route:
        allowed = p["allowed"][i]
        if allowed is not None and v not in allowed:
            return math.inf
        if p.get("locked") and p["prev"][i] >= 0 and p["prev"][i] != v:
            return math.inf
        load += p["demand"][i]
        if load > p["capacity"][v]:
            return math.inf
        nxt, delay = p["m"] + i, 0.0
        for z in p.get("incidents", []):
            if z["id"] not in seen and (z["at"][node] or z["at"][nxt]):
                delay = max(delay, z["delayMin"])
                seen.add(z["id"])
        t = max(t + p["time"][v][node][nxt] + delay, p["earliest"][i])
        latest = p.get("latest", [None] * p["k"])[i]
        if latest is not None and t > latest + 1e-9:
            return math.inf
        cost += p["wKm"] * p["km"][node][nxt]
        cost += min(max(0, t - p["due"][i]) * p["wLate"], p["wFail"]) * p["priority"][i]
        if p["prev"][i] >= 0 and p["prev"][i] != v:
            cost += p["wMove"]
        node = nxt
    return cost


def _contextual_greedy(p):
    routes, costs = [[] for _ in range(p["m"])], [0.0] * p["m"]
    paired = {a for a, _ in p.get("pairs", [])}
    for i in sorted((j for j in range(p["k"]) if j not in paired), key=lambda j: (not p.get("required", [False] * p["k"])[j], p["due"][j])):
        pair_index = next((j for j, (_, b) in enumerate(p.get("pairs", [])) if b == i), -1)
        best, increment = None, math.inf if p.get("required", [False] * p["k"])[i] else p["wFail"] * p["priority"][i]
        for v, route in enumerate(routes):
            pickup = None if pair_index < 0 or p.get("pickupOwners", [-1] * len(p.get("pairs", [])))[pair_index] == v else p["pairs"][pair_index][0]
            for at in range(len(route) + 1):
                delivery_route = route[:at] + [i] + route[at:]
                for pick_at in range(1 if pickup is None else at + 1):
                    trial = delivery_route if pickup is None else delivery_route[:pick_at] + [pickup] + delivery_route[pick_at:]
                    cost = _route_cost(p, v, trial)
                    if math.isfinite(cost) and cost - costs[v] <= increment:
                        best, increment = (v, trial, cost), cost - costs[v]
        if best is not None:
            v, routes[v], costs[v] = best
    served = {i for route in routes for i in route}
    return {"routes": routes, "dropped": [i for i in range(p["k"]) if i not in served]}


def _solve_contextual(p):
    """Optional circuits plus visit ranks encode each report's first matching leg.

    That leg ends at the first visited stop inside the zone, or the first stop of
    any route starting inside. Minimum visited ranks model history exactly without
    expanding every arc by every report. Reports first met together use their max.
    """
    m, k = p["m"], p["k"]
    seed = _contextual_greedy(p)
    if not m or not k:
        return {**seed, "solver": "ortools"}
    # Reports with identical endpoint membership always meet together: their max is exact.
    grouped = {}
    for z in p.get("incidents", []):
        key = tuple(z["at"])
        grouped[key] = max(grouped.get(key, 0.0), z["delayMin"])
    zones = [(at, round(delay * TIME)) for at, delay in grouped.items()]
    model = cp_model.CpModel()
    longest = max((max(row) for vehicle in p["time"] for row in vehicle), default=0)
    horizon = math.ceil((max([0] + p["earliest"] + p.get("starts", [])) + k * longest + sum(d / TIME for _, d in zones) + 1) * TIME)
    due = [round(x * TIME) for x in p["due"]]
    earliest = [round(x * TIME) for x in p["earliest"]]
    visits, all_arcs, objective = {}, [], []
    cost_scale = S * TIME
    for v in range(m):
        eligible = [i for i in range(k)
                    if (p["allowed"][i] is None or v in p["allowed"][i])
                    and not (p.get("locked") and p["prev"][i] >= 0 and p["prev"][i] != v)]
        times, ranks = {0: round(p.get("starts", [0] * m)[v] * TIME)}, {0: 0}
        for i in eligible:
            visit = model.new_bool_var(f"visit_{v}_{i}")
            visits[v, i] = visit
            rank = model.new_int_var(1, k + 1, f"rank_{v}_{i}")
            ranks[i + 1] = rank
            model.add(rank <= k).only_enforce_if(visit)
            model.add(rank == k + 1).only_enforce_if(visit.Not())
            times[i + 1] = model.new_int_var(0, horizon, f"time_{v}_{i}")
            model.add(times[i + 1] >= earliest[i]).only_enforce_if(visit)
            latest = p.get("latest", [None] * k)[i]
            if latest is not None:
                model.add(times[i + 1] <= math.floor(latest * TIME)).only_enforce_if(visit)
            model.add(times[i + 1] == 0).only_enforce_if(visit.Not())
            late = model.new_int_var(0, horizon + abs(due[i]), f"late_{v}_{i}")
            model.add_max_equality(late, [0, times[i + 1] - due[i]])
            if p["wLate"] > 0:
                cap = round(p["wFail"] / p["wLate"] * TIME)
                capped = model.new_int_var(0, cap, f"capped_{v}_{i}")
                model.add_min_equality(capped, [late, cap])
                charged = model.new_int_var(0, cap, f"charged_{v}_{i}")
                model.add(charged == capped).only_enforce_if(visit)
                model.add(charged == 0).only_enforce_if(visit.Not())
                objective.append(round(p["wLate"] * p["priority"][i] * S) * charged)
            if p["prev"][i] >= 0 and p["prev"][i] != v:
                objective.append(round(p["wMove"] * cost_scale) * visit)
        first = []
        for z, (at, _) in enumerate(zones):
            if at[v]:
                first.append(1)
            else:
                encounter = model.new_int_var(1, k + 1, f"first_{v}_{z}")
                candidates = [ranks[i + 1] for i in eligible if at[m + i]]
                model.add_min_equality(encounter, candidates or [k + 1])
                first.append(encounter)
        delays = {}
        for i in eligible:
            terms = [0]
            for z, (at, delay) in enumerate(zones):
                if not at[v] and not at[m + i]:
                    continue
                fresh = model.new_bool_var(f"first_at_{v}_{i}_{z}")
                model.add_implication(fresh, visits[v, i])
                model.add(ranks[i + 1] == first[z]).only_enforce_if(fresh)
                model.add(ranks[i + 1] != first[z]).only_enforce_if([visits[v, i], fresh.Not()])
                terms.append(delay * fresh)
            delays[i + 1] = model.new_int_var(0, max((d for _, d in zones), default=0), f"delay_{v}_{i}")
            model.add_max_equality(delays[i + 1], terms)
        model.add(sum(p["demand"][i] * visits[v, i] for i in eligible) <= p["capacity"][v])
        for pair_index, (pickup, delivery) in enumerate(p.get("pairs", [])):
            if p.get("pickupOwners", [-1] * len(p.get("pairs", [])))[pair_index] == v:
                if pickup in eligible:
                    model.add(visits[v, pickup] == 0)
                continue
            if pickup in eligible and delivery in eligible:
                model.add(visits[v, pickup] == visits[v, delivery])
                model.add(ranks[pickup + 1] < ranks[delivery + 1]).only_enforce_if(visits[v, delivery])
            elif pickup in eligible:
                model.add(visits[v, pickup] == 0)
            elif delivery in eligible:
                model.add(visits[v, delivery] == 0)
        # All nodes have self loops; unvisited stops are excluded from the circuit.
        empty = model.new_bool_var(f"empty_{v}")
        model.add(sum(visits[v, i] for i in eligible) == 0).only_enforce_if(empty)
        model.add(sum(visits[v, i] for i in eligible) >= 1).only_enforce_if(empty.Not())
        arcs = [(0, 0, empty)]
        selected_arcs = {(0, 0): empty}
        for i in range(k):
            arcs.append((i + 1, i + 1, visits[v, i].Not() if i in eligible else model.new_constant(1)))
        nodes = [0] + [i + 1 for i in eligible]
        for a in nodes:
            for b in nodes:
                if a == b:
                    continue
                arc = model.new_bool_var(f"arc_{v}_{a}_{b}")
                arcs.append((a, b, arc))
                selected_arcs[a, b] = arc
                if a:
                    model.add_implication(arc, visits[v, a - 1])
                if b:
                    model.add_implication(arc, visits[v, b - 1])
                if not b:  # open route: return to the circuit depot has no time/cost/effect
                    continue
                model.add(ranks[b] == ranks[a] + 1).only_enforce_if(arc)
                source, dest = (v if a == 0 else m + a - 1), m + b - 1
                objective.append(round(p["wKm"] * p["km"][source][dest] * cost_scale) * arc)
                travel = round(p["time"][v][source][dest] * TIME)
                model.add(times[b] >= times[a] + travel + delays[b]).only_enforce_if(arc)
        model.add_circuit(arcs)
        # Feasible route-aware hints avoid spending the search limit finding a first plan.
        route = [i + 1 for i in seed["routes"][v]]
        chosen = set(zip([0] + route, route + [0]))
        order = {node: rank for rank, node in enumerate(route, 1)}
        for i in eligible:
            model.add_hint(visits[v, i], int(i + 1 in order))
            model.add_hint(ranks[i + 1], order.get(i + 1, k + 1))
        for pair, arc in selected_arcs.items():
            model.add_hint(arc, int(pair in chosen))
        all_arcs.append(selected_arcs)
    drops = []
    for i in range(k):
        drop = model.new_bool_var(f"drop_{i}")
        model.add(sum(visits[v, i] for v in range(m) if (v, i) in visits) + drop == 1)
        if p.get("required", [False] * k)[i]:
            model.add(drop == 0)
        objective.append(round(p["wFail"] * p["priority"][i] * cost_scale) * drop)
        drops.append(drop)
    model.minimize(sum(objective))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 2.0
    solver.parameters.num_search_workers = 1
    status = solver.solve(model)
    if status == cp_model.INFEASIBLE:
        return {"routes": [[] for _ in range(m)], "dropped": list(range(k)), "solver": "ortools", "error": "No feasible route satisfies the required tasks and receiving windows"}
    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return {**seed, "solver": "fallback", "error": "Route-state OR-Tools search did not find an incumbent within its limit"}
    routes = []
    for arcs in all_arcs:
        successor = {a: b for (a, b), arc in arcs.items() if solver.value(arc)}
        route, node = [], successor[0]
        while node:
            route.append(node - 1)
            node = successor[node]
        routes.append(route)
    return {"routes": routes, "dropped": [i for i, drop in enumerate(drops) if solver.value(drop)], "solver": "ortools"}


def solve(p: dict) -> dict:
    m, k = p["m"], p["k"]
    if not m or not k:
        return {"routes": [[] for _ in range(m)], "dropped": list(range(k))}
    if p.get("incidents"):
        return _solve_contextual(p)
    n = 2 * m + k
    mgr = pywrapcp.RoutingIndexManager(n, m, list(range(m)), list(range(m + k, n)))
    r = pywrapcp.RoutingModel(mgr)
    scale = 1000 if p.get("stops") or p.get("latest") else 1

    for v in range(m):
        def arc(i, j, v=v):
            a, b = mgr.IndexToNode(i), mgr.IndexToNode(j)
            c = p["wKm"] * p["km"][a][b]
            if m <= b < m + k:
                prev = p["prev"][b - m]
                if prev >= 0 and prev != v:
                    c += p["wMove"]           # R: reassignment / change cost
            return int(c * S) if scale == 1 else round(c * S * scale)
        r.SetArcCostEvaluatorOfVehicle(r.RegisterTransitCallback(arc), v)

    cbs = [r.RegisterTransitCallback(lambda i, j, v=v: round(p["time"][v][mgr.IndexToNode(i)][mgr.IndexToNode(j)] * scale)) for v in range(m)]
    extended = bool(p.get("stops") or p.get("latest") or p.get("starts") or p.get("pairs"))
    horizon = math.ceil(max([1440] + p["earliest"] + p.get("starts", [])) + k * max((max(row) for vehicle in p["time"] for row in vehicle), default=0)) * scale if extended else 1440
    r.AddDimensionWithVehicleTransits(cbs, horizon if extended else 240, horizon, not bool(p.get("starts")), "T")
    T = r.GetDimensionOrDie("T")
    for v, start in enumerate(p.get("starts", [])):
        T.CumulVar(r.Start(v)).SetValue(round(start * scale))

    # driver capacity: parcel units per route (hard constraint)
    dem = r.RegisterUnaryTransitCallback(lambda i: int(p.get("demand", [1] * k)[mgr.IndexToNode(i) - m]) if m <= mgr.IndexToNode(i) < m + k else 0)
    r.AddDimensionWithVehicleCapacity(dem, 0, [int(c) for c in p.get("capacity", [10**6] * m)], True, "Cap")

    for i in range(k):
        idx = mgr.NodeToIndex(m + i)
        latest = p.get("latest", [None] * k)[i]
        # An impossible optional stop remains droppable, never made soft-feasible.
        if latest is not None and latest < p["earliest"][i]:
            r.ActiveVar(idx).SetValue(0)
            upper = horizon
        else:
            upper = horizon if latest is None else math.floor(latest * scale)
        T.CumulVar(idx).SetRange(math.ceil(p["earliest"][i] * scale), max(math.ceil(p["earliest"][i] * scale), upper))
        T.SetCumulVarSoftUpperBound(idx, round(p["due"][i] * scale), round(p["wLate"] * p["priority"][i] * S))
        al = (p.get("allowed") or [None] * k)[i]
        if al is not None:
            r.VehicleVar(idx).RemoveValues([v for v in range(m) if v not in al])   # policy: only these drivers may take this parcel
        if p.get("locked") and p["prev"][i] >= 0:
            r.VehicleVar(idx).RemoveValues([v for v in range(m) if v != p["prev"][i]])   # re-sequence only: keep the original driver
        if not p.get("required", [False] * k)[i]:
            r.AddDisjunction([idx], round(p["wFail"] * p["priority"][i] * S * scale))
    if p.get("pairs"):
        rank_cb = r.RegisterTransitCallback(lambda _i, _j: 1)
        r.AddDimension(rank_cb, 0, k + 1, True, "Order")
        order = r.GetDimensionOrDie("Order")
    for pair_index, (pickup, delivery) in enumerate(p.get("pairs", [])):
        a, b = mgr.NodeToIndex(m + pickup), mgr.NodeToIndex(m + delivery)
        owner = p.get("pickupOwners", [-1] * len(p.get("pairs", [])))[pair_index]
        if owner < 0:
            r.AddPickupAndDelivery(a, b)
            r.solver().Add(r.ActiveVar(a) == r.ActiveVar(b))
        else:
            is_owner = r.solver().IsEqualCstVar(r.VehicleVar(b), owner)
            r.solver().Add(r.ActiveVar(a) == r.ActiveVar(b) - is_owner)
        same_vehicle = r.solver().IsEqualVar(r.VehicleVar(a), r.VehicleVar(b))
        r.solver().Add(r.ActiveVar(a) <= same_vehicle)
        r.solver().Add(order.CumulVar(a) + 1 <= order.CumulVar(b) + (k + 2) * (1 - r.ActiveVar(a)))

    sp = pywrapcp.DefaultRoutingSearchParameters()
    sp.first_solution_strategy = routing_enums_pb2.FirstSolutionStrategy.PATH_CHEAPEST_ARC
    sp.local_search_metaheuristic = routing_enums_pb2.LocalSearchMetaheuristic.GUIDED_LOCAL_SEARCH
    sp.time_limit.seconds = 2
    sol = r.SolveWithParameters(sp)
    if not sol:
        return {"routes": [[] for _ in range(m)], "dropped": list(range(k)), "solver": "ortools", "error": "OR-Tools found no feasible routing incumbent"}
    routes, served = [], set()
    for v in range(m):
        i, route = r.Start(v), []
        while not r.IsEnd(i):
            node = mgr.IndexToNode(i)
            if m <= node < m + k:
                route.append(node - m); served.add(node - m)
            i = sol.Value(r.NextVar(i))
        routes.append(route)
    return {"routes": routes, "dropped": [i for i in range(k) if i not in served]}
