function s = study_case(id)
% Frozen File16 pilot instances. All device IDs refer to 1-based raw table rows.
s = struct('id',upper(id),'period_hours',0.25,'outage',[],'renew',[],'available',[], ...
    'predispatch',[],'monitor',[],'alarm_fraction',[],'unit',[],'down_mw',[],'spill_weight',0, ...
    'installed',[],'group_fraction',[],'section_rows',[],'section_limit_mw',[]);
switch upper(id)
    case 'BASE'
        return
    case {'Q1','Q3','Q4'}
        s.renew = [81;82]; s.available = [6;6]; s.predispatch = [6;6];
        s.spill_weight = 10; % score units / MWh of curtailed trial availability
        switch s.id
            case 'Q1'
                s.monitor = 235; s.alarm_fraction = 0.80; s.unit = 81; s.down_mw = 1;
            case 'Q3'
                s.installed = [10;10]; s.group_fraction = 0.55;
            case 'Q4'
                s.section_rows = [190;191]; s.section_limit_mw = 14;
        end
    case 'Q2'
        s.outage = 428;
    otherwise
        error('dali:case','Unknown case %s',id);
end
end
